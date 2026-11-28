import test from 'node:test';
import assert from 'node:assert/strict';
import {
  encryptBytes, decryptBytes, encryptBackup, decryptBackup, parseHeader,
  HEADER_LEN, MIN_ITERATIONS, MAGIC,
} from '../../app/js/backup/crypto.js';
import { BackupError } from '../../app/js/backup/errors.js';
import { passwordStrength } from '../../app/js/backup/password.js';

const PW = 'una frase larga 2026!';
const IT = MIN_ITERATIONS;
const rejects = (p, code) => assert.rejects(p, (e) => e instanceof BackupError && e.code === code);

test('ida y vuelta de bytes y de JSON (con y sin compresión)', async () => {
  const plain = new TextEncoder().encode('{"a":1,"ñ":"acentos y emoji 🙂"}'.repeat(50));
  for (const compress of [true, false]) {
    const file = await encryptBytes(plain, PW, { iterations: IT, compress });
    assert.deepEqual(await decryptBytes(file, PW), plain);
  }
  const obj = { hola: 'mundo', n: [1, 2, 3] };
  assert.deepEqual(await decryptBackup(await encryptBackup(obj, PW, { iterations: IT }), PW), obj);
});

test('cabecera: magic, versión, iteraciones, sal e IV; todo es nuevo en cada cifrado', async () => {
  const a = await encryptBytes(new Uint8Array([1, 2, 3]), PW, { iterations: IT });
  const b = await encryptBytes(new Uint8Array([1, 2, 3]), PW, { iterations: IT });
  const ha = parseHeader(a);
  const hb = parseHeader(b);
  assert.deepEqual([...a.subarray(0, 8)], [...MAGIC]);
  assert.equal(ha.version, 1);
  assert.equal(ha.iterations, IT);
  assert.equal(ha.salt.length, 16);
  assert.equal(ha.iv.length, 12);
  assert.notDeepEqual(ha.salt, hb.salt);
  assert.notDeepEqual(ha.iv, hb.iv);
  assert.notDeepEqual(a.subarray(HEADER_LEN), b.subarray(HEADER_LEN));
});

test('contraseña incorrecta: error claro y genérico', async () => {
  const file = await encryptBytes(new Uint8Array([9, 9, 9]), PW, { iterations: IT });
  await rejects(decryptBytes(file, 'otra contraseña'), 'bad_password_or_corrupt');
  await rejects(decryptBytes(file, ''), 'bad_password_or_corrupt');
  await assert.rejects(decryptBytes(file, 'otra contraseña'), /incorrecta, o el archivo fue modificado/);
});

test('archivo alterado: un bit cambiado en cualquier zona falla igual, sin distinguir la causa', async () => {
  const file = await encryptBytes(new TextEncoder().encode('datos financieros'), PW, { iterations: IT });
  // sal (17), IV (33), ciphertext (45) y etiqueta (último byte); iteraciones y banderas también están autenticadas.
  for (const pos of [17, 33, HEADER_LEN, file.length - 1]) {
    const bad = file.slice();
    bad[pos] ^= 0x01;
    await rejects(decryptBytes(bad, PW), 'bad_password_or_corrupt');
  }
  const iterBump = file.slice();
  iterBump[16] ^= 0x01; // iteraciones +1: cambia la clave Y el AAD
  await rejects(decryptBytes(iterBump, PW), 'bad_password_or_corrupt');
});

test('archivos que no son respaldos o están incompletos', async () => {
  await rejects(decryptBytes(new TextEncoder().encode('hola esto no es un respaldo, solo texto cualquiera'), PW), 'not_backup');
  await rejects(decryptBytes(new Uint8Array(0), PW), 'not_backup');
  const file = await encryptBytes(new Uint8Array(100), PW, { iterations: IT });
  await rejects(decryptBytes(file.subarray(0, 30), PW), 'not_backup');
  await rejects(decryptBytes(file.subarray(0, file.length - 5), PW), 'bad_password_or_corrupt');
});

test('versión de formato futura se rechaza con mensaje propio; parámetros absurdos también', async () => {
  const file = await encryptBytes(new Uint8Array(10), PW, { iterations: IT });
  const future = file.slice();
  future[9] = 2;
  await rejects(decryptBytes(future, PW), 'unsupported_version');
  const lowIter = file.slice();
  new DataView(lowIter.buffer).setUint32(13, 1000);
  await rejects(decryptBytes(lowIter, PW), 'not_backup');
  const hugeIter = file.slice();
  new DataView(hugeIter.buffer).setUint32(13, 4_000_000_000);
  await rejects(decryptBytes(hugeIter, PW), 'not_backup');
});

test('contraseña corta o iteraciones bajas no se aceptan al cifrar', async () => {
  await rejects(encryptBytes(new Uint8Array(1), 'corta', { iterations: IT }), 'weak_password');
  await assert.rejects(encryptBytes(new Uint8Array(1), PW, { iterations: 1000 }), RangeError);
});

test('la contraseña se normaliza (NFC): mismo texto con acento compuesto o descompuesto abre el archivo', async () => {
  const file = await encryptBytes(new Uint8Array([1]), 'contraseña-ñandú-2026', { iterations: IT });
  assert.deepEqual(await decryptBytes(file, 'contraseña-ñandú-2026'.normalize('NFD')), new Uint8Array([1]));
});

test('medidor de fortaleza', () => {
  assert.equal(passwordStrength('').score, 0);
  assert.equal(passwordStrength('12345678').ok, false);
  assert.equal(passwordStrength('aaaaaaaaaa').ok, false);
  assert.equal(passwordStrength('corta').ok, false);
  assert.ok(passwordStrength('caballo bateria grapa 91').score >= 3);
  assert.equal(passwordStrength('caballo bateria grapa 91').ok, true);
  assert.ok(passwordStrength('Zebra9Lmn1').score >= 2);
});
