// Fachada de alto nivel (la usa la vista): respaldo cifrado, apertura y restauración.
import { exportAll } from './export.js';
import { importAll, previewBackup } from './import.js';
import { encryptBackup, decryptBackup } from './crypto.js';
import { BackupError } from './errors.js';

const pad = (n) => String(n).padStart(2, '0');

/** gastos-respaldo-AAAA-MM-DD-HHMM.gastosbak (hora del dispositivo; solo para nombrar el archivo). */
export function backupFileName(ms = Date.now()) {
  const d = new Date(ms);
  return `gastos-respaldo-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.gastosbak`;
}

/** Exporta todo y lo cifra. -> { bytes, fileName, counts, integrityProblems, includesRaw } */
export async function createEncryptedBackup(db, password, { includeRaw = false, iterations, now = Date.now } = {}) {
  const data = await exportAll(db, { includeRaw, now });
  const bytes = await encryptBackup(data, password, iterations ? { iterations } : undefined);
  return {
    bytes, fileName: backupFileName(now()), counts: data.counts,
    integrityProblems: data.integrity_problems || [], includesRaw: includeRaw,
  };
}

/** Descifra, valida y devuelve { data, preview } sin escribir nada. */
export async function openEncryptedBackup(bytes, password, opts) {
  const data = await decryptBackup(bytes, password);
  return { data, preview: previewBackup(data, opts) };
}

/** Descifra, valida y restaura (reemplazo atómico, con respaldo previo automático). */
export async function restoreEncryptedBackup(db, bytes, password, opts) {
  const { data } = await openEncryptedBackup(bytes, password, opts);
  return importAll(db, data, { mode: 'replace', ...opts });
}

export { BackupError };
