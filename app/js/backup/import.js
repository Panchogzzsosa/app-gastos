// Restauración: valida TODO primero y luego reemplaza los datos en UNA sola transacción (todo o nada).
import { BackupError } from './errors.js';
import { validateBackup } from './validate.js';
import { APP_SCHEMA_VERSION } from './export.js';
import { INSERT_ORDER, DELETE_ORDER, columnsFor } from './spec.js';

/** Tope de sentencias por transacción del puente Java (DbBridge.MAX_STATEMENTS). */
export const MAX_STATEMENTS = 1000;
const MAX_VARS = 900;      // SQLite de Android 11: 999 variables por sentencia
const MAX_ROWS_PER_INSERT = 500;
const REOPEN_LIMIT = 900;
let busy = false;

const chunks = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

/** Resumen para la vista previa (valida igual que importar, sin escribir). */
export function previewBackup(data, { appSchemaVersion = APP_SCHEMA_VERSION } = {}) {
  const v = validateBackup(data, { appSchemaVersion });
  const movs = v.tables.movements;
  let first = null;
  let last = null;
  for (const m of movs) {
    if (first === null || m.occurred_at < first) first = m.occurred_at;
    if (last === null || m.occurred_at > last) last = m.occurred_at;
  }
  return {
    exportedAt: data.exported_at ?? null, schemaVersion: v.schemaVersion, counts: v.counts,
    movements: movs.length, accounts: v.tables.accounts.length, categories: v.tables.categories.length,
    firstMovementAt: first, lastMovementAt: last,
    hasRaw: Array.isArray(data.tables.raw_notifications), rawCount: v.raw ? v.raw.length : 0,
  };
}

/** Qué vínculos a avisos crudos coinciden con los avisos que ya hay en ESTE teléfono (mismo id y misma huella). */
async function verifiedRawIds(db, rawLinks) {
  const ok = new Set();
  for (const part of chunks([...rawLinks.keys()], 500)) {
    const rows = await db.query(`SELECT id, content_hash FROM raw_notifications WHERE id IN (${part.map(() => '?').join(',')})`, part);
    for (const r of rows) if (rawLinks.get(r.id) === r.content_hash) ok.add(r.id);
  }
  return ok;
}

function buildStatements(v, schemaVersion, okRaw) {
  const stmts = DELETE_ORDER.map((t) => ({ sql: `DELETE FROM ${t}`, params: [] }));
  let rawDropped = 0;
  for (const name of INSERT_ORDER) {
    let rows = v.tables[name];
    if (name === 'movements') {
      rows = rows.map((m) => {
        if (m.raw_id !== null && !okRaw.has(m.raw_id)) { rawDropped++; return { ...m, raw_id: null }; }
        return m;
      });
    } else if (name === 'movement_sources') {
      const kept = rows.filter((s) => okRaw.has(s.raw_id));
      rawDropped += rows.length - kept.length;
      rows = kept;
    }
    if (!rows.length) continue;
    const cols = columnsFor(name, schemaVersion);
    const per = Math.max(1, Math.min(MAX_ROWS_PER_INSERT, Math.floor(MAX_VARS / cols.length)));
    const one = `(${cols.map(() => '?').join(', ')})`;
    for (const part of chunks(rows, per)) {
      stmts.push({
        sql: `INSERT INTO ${name} (${cols.join(', ')}) VALUES ${part.map(() => one).join(', ')}`,
        params: part.flatMap((r) => cols.map((c) => r[c])),
      });
    }
  }
  return { stmts, rawDropped };
}

/** Avisos recibidos tras el respaldo que quedaron sin movimiento se reabren para que el procesador los reconstruya. */
async function reopenOrphanRaw(db, exportedAt) {
  try {
    const rows = await db.query(
      `SELECT id FROM raw_notifications WHERE processed_at IS NOT NULL AND process_status = 'parsed' AND received_at >= ?
       AND id NOT IN (SELECT raw_id FROM movements WHERE raw_id IS NOT NULL)
       AND id NOT IN (SELECT raw_id FROM movement_sources) ORDER BY id LIMIT ${REOPEN_LIMIT}`, [Number.isSafeInteger(exportedAt) ? exportedAt : 0]);
    if (!rows.length) return 0;
    await db.transaction(rows.map((r) => ({ sql: 'UPDATE raw_notifications SET processed_at = ?, process_status = ? WHERE id = ?', params: [null, null, r.id] })));
    return rows.length;
  } catch {
    return 0; // mejora opcional: la restauración ya quedó confirmada
  }
}

/**
 * Reemplaza los datos actuales por los del respaldo. Todo o nada: si algo falla, la base queda intacta.
 * No restaura raw_notifications (el puente impide escribirlas); los vínculos a avisos solo se conservan si
 * el aviso con el mismo id y huella existe en este teléfono.
 */
export async function importAll(db, data, { mode = 'replace', appSchemaVersion = APP_SCHEMA_VERSION, preBackup = true, reopenRaw = true } = {}) {
  if (mode !== 'replace') throw new BackupError('bad_mode', 'Solo se admite restaurar reemplazando los datos actuales.');
  if (busy) throw new BackupError('busy', 'Ya hay una restauración en curso.');
  busy = true;
  try {
    const v = validateBackup(data, { appSchemaVersion });
    const dbVer = (await db.query('SELECT MAX(version) AS v FROM schema_migrations'))[0]?.v;
    if (!Number.isSafeInteger(dbVer) || dbVer < v.schemaVersion) {
      throw new BackupError('future_schema', 'La base de datos de este teléfono es más antigua que el respaldo. Abre la app actualizada primero.');
    }
    const okRaw = await verifiedRawIds(db, v.rawLinks);
    const { stmts, rawDropped } = buildStatements(v, v.schemaVersion, okRaw);
    if (stmts.length > MAX_STATEMENTS) {
      throw new BackupError('too_large', 'Hay demasiados datos para restaurar en una sola operación segura. No se cambió nada.');
    }
    let backup = null;
    if (preBackup) {
      try { backup = (await db.backup?.()) ?? null; } catch {
        throw new BackupError('prebackup_failed', 'No se pudo crear el respaldo previo, así que no se restauró nada.');
      }
    }
    try {
      await db.transaction(stmts);
    } catch (e) {
      const err = new BackupError('invalid_data', 'La base de datos rechazó el respaldo. No se cambió nada.');
      err.cause = e;
      throw err;
    }
    const check = await db.queryBatch([{ sql: 'SELECT COUNT(*) AS n FROM movements' }, { sql: 'SELECT COUNT(*) AS n FROM accounts' }]);
    if (check[0].rows[0].n !== v.tables.movements.length || check[1].rows[0].n !== v.tables.accounts.length) {
      throw new BackupError('invalid_data', 'La restauración no coincide con el respaldo. Revisa tus datos.');
    }
    const reopened = reopenRaw ? await reopenOrphanRaw(db, data.exported_at) : 0;
    return {
      ok: true, counts: v.counts, preBackup: backup, rawLinksDropped: rawDropped,
      rawSkipped: v.raw ? v.raw.length : 0, reopenedRaw: reopened,
    };
  } finally {
    busy = false;
  }
}
