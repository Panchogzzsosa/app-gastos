// Entrega y lectura de archivos de respaldo.
// El WebView no tiene DOWNLOAD ni selector de archivos por omisión: el guardado va por el puente nativo
// (`GastosDB.saveFile`, Storage Access Framework) y, si no existe, por Blob + <a download> (solo navegador).
export const BACKUP_MIME = 'application/octet-stream';
export const MAX_BACKUP_BYTES = 128 * 1024 * 1024;

export function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Lee un File/Blob elegido por el usuario. */
export async function readPickedFile(file, { maxBytes = MAX_BACKUP_BYTES } = {}) {
  if (!file) throw new RangeError('Elige un archivo.');
  if (file.size > maxBytes) throw new RangeError('El archivo es demasiado grande para ser un respaldo de Gastos.');
  return new Uint8Array(await file.arrayBuffer());
}

const NO_METHOD = 'Esta versión de Gastos todavía no puede guardar archivos desde la app. Actualiza la app; tu respaldo no se guardó.';

/**
 * Guarda el respaldo para el usuario.
 * Contrato del puente (propuesto, ver informe): `GastosDB.saveFile(fileName, mimeType, base64)` abre el selector de
 * documentos del sistema (ACTION_CREATE_DOCUMENT) y devuelve JSON. Puede responder `{"ok":true,"pending":true,"token":"t"}`
 * y avisar luego con `window.__gastosSaveDone("t", {ok, error?})`, o `{"ok":true,"saved":true}` si ya terminó.
 * -> { ok: true, via: 'bridge'|'download' } | { ok: false, reason: 'cancelled'|'no_save_method'|'io', message }
 */
export async function saveBackupFile(name, bytes, { mimeType = BACKUP_MIME, win = globalThis, timeoutMs = 5 * 60_000 } = {}) {
  const native = win.GastosDB;
  if (native && typeof native.saveFile === 'function') {
    let first;
    try {
      const raw = native.saveFile(name, mimeType, bytesToBase64(bytes));
      first = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return { ok: false, reason: 'io', message: 'No se pudo abrir el selector para guardar el archivo.' };
    }
    if (!first || first.ok !== true) return failure(first && first.error);
    if (!first.pending) return { ok: true, via: 'bridge' };
    return new Promise((resolve) => {
      const prev = win.__gastosSaveDone;
      const timer = setTimeout(() => { win.__gastosSaveDone = prev; resolve(failure('io')); }, timeoutMs);
      win.__gastosSaveDone = (token, result) => {
        if (token !== first.token) { if (typeof prev === 'function') prev(token, result); return; }
        clearTimeout(timer);
        win.__gastosSaveDone = prev;
        resolve(result && result.ok ? { ok: true, via: 'bridge' } : failure(result && result.error));
      };
    });
  }
  if (native) return { ok: false, reason: 'no_save_method', message: NO_METHOD };
  const doc = win.document;
  if (!doc || typeof win.URL?.createObjectURL !== 'function') {
    return { ok: false, reason: 'no_save_method', message: 'Este entorno no permite guardar archivos.' };
  }
  const url = win.URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const a = doc.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => win.URL.revokeObjectURL(url), 30_000);
  return { ok: true, via: 'download' };
}

function failure(code) {
  if (code === 'cancelled') return { ok: false, reason: 'cancelled', message: 'No se guardó el archivo (cancelado).' };
  return { ok: false, reason: 'io', message: 'No se pudo guardar el archivo.' };
}

/** Texto para el CSV u otros contenidos de texto. */
export const saveTextFile = (name, text, opts = {}) => saveBackupFile(name, new TextEncoder().encode(text), { mimeType: 'text/csv', ...opts });
