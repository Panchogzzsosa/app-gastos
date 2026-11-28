// Exportación: todas las tablas de JS (+ avisos crudos opcionales) a un objeto JSON, y movimientos a CSV.
import { migrations } from '../db/migrations/index.js';
import { localParts } from '../ledger/time.js';
import { BackupError } from './errors.js';
import { TABLES, RAW_COLUMNS, SCHEMA_MIGRATIONS_COLS } from './spec.js';
import { toCsv, num, centsToDecimal } from './csv.js';
import { validateBackup } from './validate.js';

export const BACKUP_FORMAT = 'gastos-backup';
export const BACKUP_FORMAT_VERSION = 1;
/** Última versión de esquema que conoce esta app. */
export const APP_SCHEMA_VERSION = migrations.length ? migrations[migrations.length - 1].version : 0;

const PAGE = 1000; // el puente recorta a 2000 filas; se pagina siempre

async function readAll(db, table, order, columns) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    // `table` y `order` salen de constantes de spec.js, nunca de datos del usuario.
    const page = await db.query(`SELECT * FROM ${table} ORDER BY ${order} LIMIT ${PAGE} OFFSET ?`, [offset]);
    for (const r of page) {
      const extra = Object.keys(r).filter((k) => !(k in columns));
      if (extra.length) {
        throw new BackupError('schema_drift', `La tabla ${table} tiene columnas que el respaldo no conoce (${extra.join(', ')}). Actualiza la app.`);
      }
      rows.push(r);
    }
    if (page.length < PAGE) break;
  }
  return rows;
}

const chunks = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

/** Huellas (content_hash) de los avisos crudos que referencian los movimientos: permiten verificar el vínculo al restaurar. */
async function rawLinks(db, tables) {
  const ids = new Set();
  for (const m of tables.movements) if (Number.isSafeInteger(m.raw_id)) ids.add(m.raw_id);
  for (const s of tables.movement_sources || []) if (Number.isSafeInteger(s.raw_id)) ids.add(s.raw_id);
  const out = [];
  for (const part of chunks([...ids], 500)) {
    const rows = await db.query(`SELECT id, content_hash FROM raw_notifications WHERE id IN (${part.map(() => '?').join(',')}) ORDER BY id`, part);
    for (const r of rows) out.push({ id: r.id, content_hash: r.content_hash });
  }
  return out;
}

/**
 * Exporta TODO a un objeto JSON. No cifra (ver crypto.js). `meta.integrity_problems` lista problemas que
 * impedirían restaurar el respaldo tal cual (vacío = restaurable).
 */
export async function exportAll(db, { includeRaw = false, now = Date.now, validate = true } = {}) {
  const ver = (await db.query('SELECT MAX(version) AS v FROM schema_migrations'))[0]?.v;
  if (!Number.isSafeInteger(ver) || ver < 1) throw new BackupError('invalid_data', 'La base de datos no está inicializada.');
  if (ver > APP_SCHEMA_VERSION) throw new BackupError('future_schema', 'La base de datos es más nueva que esta app.');

  const tables = {};
  for (const name of Object.keys(TABLES)) {
    if (TABLES[name].since > ver) continue;
    tables[name] = await readAll(db, name, TABLES[name].order, TABLES[name].cols);
  }
  tables.schema_migrations = await readAll(db, 'schema_migrations', 'version', SCHEMA_MIGRATIONS_COLS);
  if (includeRaw) tables.raw_notifications = await readAll(db, 'raw_notifications', 'id', RAW_COLUMNS);

  const exportedAt = now();
  const data = {
    format: BACKUP_FORMAT,
    format_version: BACKUP_FORMAT_VERSION,
    schema_version: ver,
    exported_at: exportedAt,
    exported_at_iso: new Date(exportedAt).toISOString(),
    includes_raw_notifications: Boolean(includeRaw),
    raw_links: await rawLinks(db, tables),
    counts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])),
    tables,
  };
  if (validate) {
    const problems = validateBackup(data, { collect: true }).problems;
    data.integrity_problems = problems.slice(0, 20);
  }
  return data;
}

// ------------------------------------------------------------------ CSV

const KIND = { expense: 'Gasto', income: 'Ingreso', transfer: 'Transferencia', card_payment: 'Pago de tarjeta', refund: 'Reembolso', adjustment: 'Ajuste' };
const STATUS = { confirmed: 'Confirmado', pending: 'Pendiente', review: 'En revisión', reversed: 'Revertido' };
const SOURCE = { notification: 'Aviso', manual: 'Manual', import: 'Importado', system: 'Sistema' };
const pad = (n) => String(n).padStart(2, '0');

export const CSV_HEADER = [
  'ID', 'Fecha', 'Hora', 'Tipo', 'Estado', 'Cuenta', 'Dirección', 'Monto', 'Monto con signo', 'Moneda',
  'Moneda original', 'Monto original', 'Categoría', 'Partes', 'Comercio', 'Descripción', 'Notas', 'Etiquetas', 'Origen',
];

/** Movimientos a CSV (UTF-8 con BOM). Fechas en America/Mexico_City. Solo lectura. */
export async function exportMovementsCsv(db) {
  const [accounts, categories] = await Promise.all([
    readAll(db, 'accounts', 'id', TABLES.accounts.cols),
    readAll(db, 'categories', 'id', TABLES.categories.cols),
  ]);
  const accName = new Map(accounts.map((a) => [a.id, a]));
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const tags = new Map();
  for (let off = 0; ; off += PAGE) {
    const page = await db.query(
      'SELECT mt.movement_id AS mid, t.name AS name FROM movement_tags mt JOIN tags t ON t.id = mt.tag_id ORDER BY mt.movement_id, t.name LIMIT ? OFFSET ?', [PAGE, off]);
    for (const r of page) (tags.get(r.mid) || tags.set(r.mid, []).get(r.mid)).push(r.name);
    if (page.length < PAGE) break;
  }
  const splits = new Map();
  for (let off = 0; ; off += PAGE) {
    const page = await db.query('SELECT movement_id, category_id, amount_cents FROM movement_splits ORDER BY movement_id, id LIMIT ? OFFSET ?', [PAGE, off]);
    for (const r of page) (splits.get(r.movement_id) || splits.set(r.movement_id, []).get(r.movement_id)).push(r);
    if (page.length < PAGE) break;
  }
  const rows = [];
  for (let off = 0; ; off += PAGE) {
    const page = await db.query('SELECT * FROM movements ORDER BY occurred_at, id LIMIT ? OFFSET ?', [PAGE, off]);
    for (const m of page) {
      const p = localParts(m.occurred_at);
      const parts = (splits.get(m.id) || []).map((s) => `${catName.get(s.category_id) ?? 'Sin categoría'} ${centsToDecimal(s.amount_cents)}`).join(' | ');
      rows.push([
        num(String(m.id)),
        `${p.y}-${pad(p.m)}-${pad(p.d)}`, `${pad(p.h)}:${pad(p.min)}`,
        KIND[m.kind] ?? m.kind, STATUS[m.status] ?? m.status,
        m.account_id == null ? '' : (accName.get(m.account_id)?.name ?? ''),
        m.direction === 'in' ? 'Entrada' : 'Salida',
        num(centsToDecimal(m.amount_cents)),
        num(centsToDecimal(m.direction === 'in' ? m.amount_cents : -m.amount_cents)),
        accName.get(m.account_id)?.currency ?? 'MXN',
        m.original_currency ?? '',
        m.original_amount_cents == null ? '' : num(centsToDecimal(m.original_amount_cents)),
        m.has_splits ? '' : (catName.get(m.category_id) ?? ''),
        parts,
        m.merchant_raw ?? m.merchant_norm ?? '', m.description ?? '', m.notes ?? '',
        (tags.get(m.id) || []).join('; '), SOURCE[m.source] ?? m.source,
      ]);
    }
    if (page.length < PAGE) break;
  }
  return toCsv(CSV_HEADER, rows);
}
