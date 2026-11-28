// Cifrado de respaldos con WebCrypto (Node 24: globalThis.crypto.subtle; WebView: contexto seguro HTTPS).
//
// Formato del archivo (todo big-endian), la cabecera completa (45 bytes) se autentica como AAD de AES-GCM:
//   0   8  magic "GASTOSBK"
//   8   2  versión del formato (1)
//  10   1  KDF (1 = PBKDF2-HMAC-SHA256)
//  11   1  cifrado (1 = AES-256-GCM)
//  12   1  banderas (bit0 = el texto plano está comprimido con gzip)
//  13   4  iteraciones de PBKDF2
//  17  16  sal aleatoria
//  33  12  IV aleatorio (nuevo en cada cifrado)
//  45   …  texto cifrado + etiqueta GCM (16 bytes)
// La sal y el IV son nuevos en cada archivo, por lo que la pareja (clave, IV) nunca se repite.
import { BackupError } from './errors.js';

export const MAGIC = new Uint8Array([0x47, 0x41, 0x53, 0x54, 0x4f, 0x53, 0x42, 0x4b]); // "GASTOSBK"
export const FORMAT_VERSION = 1;
export const KDF_PBKDF2_SHA256 = 1;
export const CIPHER_AES256_GCM = 1;
export const FLAG_GZIP = 1;
export const HEADER_LEN = 45;
export const SALT_LEN = 16;
export const IV_LEN = 12;
export const TAG_LEN = 16;
export const MIN_ITERATIONS = 310_000;
export const DEFAULT_ITERATIONS = 600_000;
export const MAX_ITERATIONS = 10_000_000; // tope al leer: evita que un archivo hostil bloquee el teléfono
export const MIN_PASSWORD_LENGTH = 8;

const MSG_WRONG = 'Contraseña incorrecta, o el archivo fue modificado o está dañado.';
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

function getCrypto() {
  const c = globalThis.crypto;
  if (!c || !c.subtle || typeof c.getRandomValues !== 'function') {
    throw new BackupError('no_crypto', 'Este dispositivo no ofrece cifrado seguro (WebCrypto). No se puede cifrar ni abrir el respaldo.');
  }
  return c;
}

const randomBytes = (n) => getCrypto().getRandomValues(new Uint8Array(n));
const normalizePassword = (p) => String(p).normalize('NFC');

async function deriveKey(password, salt, iterations, usage) {
  const { subtle } = getCrypto();
  const base = await subtle.importKey('raw', enc.encode(normalizePassword(password)), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, usage);
}

async function through(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
const canGzip = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

function writeHeader({ iterations, salt, iv, flags }) {
  const h = new Uint8Array(HEADER_LEN);
  const v = new DataView(h.buffer);
  h.set(MAGIC, 0);
  v.setUint16(8, FORMAT_VERSION);
  h[10] = KDF_PBKDF2_SHA256;
  h[11] = CIPHER_AES256_GCM;
  h[12] = flags;
  v.setUint32(13, iterations);
  h.set(salt, 17);
  h.set(iv, 33);
  return h;
}

/** Lee y valida la cabecera sin necesitar la contraseña. Lanza BackupError claro si no es un respaldo válido. */
export function parseHeader(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('bytes debe ser Uint8Array');
  const looksMagic = bytes.length >= MAGIC.length && MAGIC.every((b, i) => bytes[i] === b);
  if (!looksMagic) throw new BackupError('not_backup', 'Este archivo no es un respaldo de Gastos.');
  if (bytes.length < HEADER_LEN + TAG_LEN) throw new BackupError('not_backup', 'El archivo está incompleto o cortado.');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = v.getUint16(8);
  if (version > FORMAT_VERSION) {
    throw new BackupError('unsupported_version', 'Este respaldo se creó con una versión más nueva de Gastos. Actualiza la app para abrirlo.');
  }
  if (version !== FORMAT_VERSION || bytes[10] !== KDF_PBKDF2_SHA256 || bytes[11] !== CIPHER_AES256_GCM || (bytes[12] & ~FLAG_GZIP) !== 0) {
    throw new BackupError('not_backup', 'El formato del archivo no se reconoce.');
  }
  const iterations = v.getUint32(13);
  if (iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new BackupError('not_backup', 'El archivo tiene parámetros de cifrado no válidos.');
  }
  return {
    version, iterations, gzip: (bytes[12] & FLAG_GZIP) !== 0,
    salt: bytes.slice(17, 17 + SALT_LEN), iv: bytes.slice(33, 33 + IV_LEN), flags: bytes[12], header: bytes.slice(0, HEADER_LEN),
  };
}

/** Cifra bytes con una contraseña. Devuelve el archivo completo (cabecera + texto cifrado + etiqueta). */
export async function encryptBytes(plain, password, { iterations = DEFAULT_ITERATIONS, compress = true } = {}) {
  if (typeof password !== 'string' || [...password].length < MIN_PASSWORD_LENGTH) {
    throw new BackupError('weak_password', `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`);
  }
  if (!Number.isInteger(iterations) || iterations < MIN_ITERATIONS || iterations > MAX_ITERATIONS) {
    throw new RangeError(`iterations debe estar entre ${MIN_ITERATIONS} y ${MAX_ITERATIONS}`);
  }
  const { subtle } = getCrypto();
  const gzip = compress && canGzip();
  const body = gzip ? await through(plain, new CompressionStream('gzip')) : plain;
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const header = writeHeader({ iterations, salt, iv, flags: gzip ? FLAG_GZIP : 0 });
  const key = await deriveKey(password, salt, iterations, ['encrypt']);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header, tagLength: 128 }, key, body));
  const out = new Uint8Array(HEADER_LEN + ct.length);
  out.set(header, 0);
  out.set(ct, HEADER_LEN);
  return out;
}

/**
 * Descifra un archivo de respaldo. Contraseña incorrecta y archivo alterado dan el MISMO error
 * (AES-GCM no los distingue y no se filtra nada adicional).
 */
export async function decryptBytes(file, password) {
  const h = parseHeader(file);
  const { subtle } = getCrypto();
  let plain;
  try {
    const key = await deriveKey(typeof password === 'string' ? password : '', h.salt, h.iterations, ['decrypt']);
    plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: h.iv, additionalData: h.header, tagLength: 128 }, key, file.subarray(HEADER_LEN)));
  } catch (e) {
    if (e instanceof BackupError) throw e;
    throw new BackupError('bad_password_or_corrupt', MSG_WRONG);
  }
  if (!h.gzip) return plain;
  if (!canGzip()) throw new BackupError('no_crypto', 'Este dispositivo no puede descomprimir el respaldo.');
  try {
    return await through(plain, new DecompressionStream('gzip'));
  } catch {
    throw new BackupError('bad_password_or_corrupt', MSG_WRONG);
  }
}

/** Serializa un objeto a JSON y lo cifra. */
export const encryptBackup = (obj, password, opts) => encryptBytes(enc.encode(JSON.stringify(obj)), password, opts);

/** Descifra y parsea el JSON. */
export async function decryptBackup(file, password) {
  const plain = await decryptBytes(file, password);
  try {
    return JSON.parse(dec.decode(plain));
  } catch {
    throw new BackupError('invalid_data', 'El contenido del respaldo no se pudo leer.');
  }
}
