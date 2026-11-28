// Consultas propias de la app sobre el esquema del contrato (cuando el repo no ofrece el helper).
// Todo parametrizado: nunca se interpolan valores en el SQL.
import { likePattern } from '../db/repo/sql.js';

const MAX = 2000;

/** Movimientos del rango [start,end) con sus partes (`splits`) para las funciones de ledger/. */
export async function monthMovements(db, range) {
  const [{ rows }, { rows: splits }] = await db.queryBatch([
    { sql: 'SELECT * FROM movements WHERE occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at DESC, id DESC LIMIT ?', params: [range.start, range.end, MAX] },
    { sql: `SELECT s.* FROM movement_splits s JOIN movements m ON m.id = s.movement_id
            WHERE m.has_splits = 1 AND m.occurred_at >= ? AND m.occurred_at < ?`, params: [range.start, range.end] },
  ]);
  const by = new Map();
  for (const s of splits) { if (!by.has(s.movement_id)) by.set(s.movement_id, []); by.get(s.movement_id).push(s); }
  return rows.map((m) => ({ ...m, splits: by.get(m.id) || [] }));
}

/**
 * Página de movimientos con todos los filtros de la pantalla.
 * f: {from,to,text,accountId,categoryId,minCents,maxCents,state,limit,offset}
 * state: 'activos' (por omisión: sin eliminados) | 'revisar' | 'pendientes' | 'sin_categoria' | 'eliminados' | 'todos'
 */
export async function listMovementsPage(db, f = {}) {
  const w = [];
  const p = [];
  const add = (sql, ...vals) => { w.push(sql); p.push(...vals); };
  if (f.from != null) add('m.occurred_at >= ?', f.from);
  if (f.to != null) add('m.occurred_at < ?', f.to);
  if (f.accountId != null) add('m.account_id = ?', f.accountId);
  if (f.categoryId != null) {
    add('(m.category_id = ? OR EXISTS (SELECT 1 FROM movement_splits s WHERE s.movement_id = m.id AND s.category_id = ?))', f.categoryId, f.categoryId);
  }
  if (f.minCents != null) add('m.amount_cents >= ?', f.minCents);
  if (f.maxCents != null) add('m.amount_cents <= ?', f.maxCents);
  if (f.text && String(f.text).trim()) {
    const pat = likePattern(String(f.text).trim());
    add("(m.merchant_raw LIKE ? ESCAPE '\\' OR m.merchant_norm LIKE ? ESCAPE '\\' OR m.description LIKE ? ESCAPE '\\' OR m.notes LIKE ? ESCAPE '\\')", pat, pat, pat, pat);
  }
  switch (f.state || 'activos') {
    case 'revisar': add("(m.status = 'review' OR EXISTS (SELECT 1 FROM review_items r WHERE r.movement_id = m.id AND r.resolved_at IS NULL))"); break;
    case 'pendientes': add("m.status = 'pending'"); break;
    case 'sin_categoria': add("m.kind = 'expense' AND m.category_id IS NULL AND m.has_splits = 0 AND m.status != 'reversed'"); break;
    case 'eliminados': add("m.status = 'reversed'"); break;
    case 'todos': break;
    default: add("m.status != 'reversed'");
  }
  const where = w.length ? `WHERE ${w.join(' AND ')}` : '';
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 500);
  const offset = Math.max(f.offset ?? 0, 0);
  const [{ rows }, { rows: cnt }] = await db.queryBatch([
    { sql: `SELECT m.* FROM movements m ${where} ORDER BY m.occurred_at DESC, m.id DESC LIMIT ? OFFSET ?`, params: [...p, limit + 1, offset] },
    { sql: `SELECT COUNT(*) AS n FROM movements m ${where}`, params: p },
  ]);
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit, total: cnt[0].n };
}

export async function openReviewIds(db) {
  const rows = await db.query('SELECT DISTINCT movement_id FROM review_items WHERE resolved_at IS NULL');
  return new Set(rows.map((r) => r.movement_id));
}

/** Cola: avisos abiertos con su movimiento (más antiguos primero para recorrerlos en orden). */
export async function openReviewRows(db, limit = 200) {
  const rows = await db.query(
    `SELECT r.id AS review_id, r.reasons_json, r.opened_at AS review_opened_at, m.*
     FROM review_items r JOIN movements m ON m.id = r.movement_id
     WHERE r.resolved_at IS NULL AND m.status != 'reversed' ORDER BY r.opened_at, r.id LIMIT ?`, [limit]);
  return rows.map((r) => ({ ...r, reasons: JSON.parse(r.reasons_json) }));
}

/** Gastos sin categoría que no están ya en la cola de revisión. */
export function uncategorizedExpenses(db, limit = 200) {
  return db.query(
    `SELECT m.* FROM movements m WHERE m.kind = 'expense' AND m.category_id IS NULL AND m.has_splits = 0
       AND m.status IN ('confirmed','pending')
       AND m.id NOT IN (SELECT movement_id FROM review_items WHERE resolved_at IS NULL)
     ORDER BY m.occurred_at DESC, m.id DESC LIMIT ?`, [limit]);
}

export async function resolveOpenReviewsFor(db, movementId, resolution, ts = Date.now()) {
  await db.exec('UPDATE review_items SET resolved_at = ?, resolution = ? WHERE movement_id = ? AND resolved_at IS NULL', [ts, resolution, movementId]);
}

export async function suggestCategoryFor(db, merchantNorm) {
  if (!merchantNorm) return null;
  const r = (await db.query(
    `SELECT category_id FROM movements WHERE merchant_norm = ? AND category_id IS NOT NULL
     GROUP BY category_id ORDER BY COUNT(*) DESC, MAX(occurred_at) DESC LIMIT 1`, [merchantNorm]))[0];
  return r ? r.category_id : null;
}

/** Correcciones de categoría hechas por el usuario (para sugerir reglas tras 2 iguales). */
export function userCorrections(db, limit = 300) {
  return db.query(
    `SELECT m.merchant_norm AS merchant_norm, CAST(h.new_value AS INTEGER) AS category_id, h.ts AS ts
     FROM movement_history h JOIN movements m ON m.id = h.movement_id
     WHERE h.field = 'category_id' AND h.actor = 'user' AND h.new_value IS NOT NULL AND m.merchant_norm IS NOT NULL
     ORDER BY h.ts DESC LIMIT ?`, [limit]);
}

export async function categoryUsage(db) {
  const rows = await db.query('SELECT category_id, COUNT(*) AS n FROM movements WHERE category_id IS NOT NULL GROUP BY category_id');
  return new Map(rows.map((r) => [r.category_id, r.n]));
}

export function sourcesFor(db, movementId) {
  return db.query(
    `SELECT r.* FROM raw_notifications r WHERE r.id IN (SELECT raw_id FROM movement_sources WHERE movement_id = ?)
        OR r.id = (SELECT raw_id FROM movements WHERE id = ?) ORDER BY r.post_time, r.id`, [movementId, movementId]);
}

export async function rawCounts(db) {
  const rows = await db.query(
    `SELECT COALESCE(process_status, 'pendiente') AS status, COUNT(*) AS n, MAX(post_time) AS last_post FROM raw_notifications GROUP BY COALESCE(process_status, 'pendiente')`);
  const out = { total: 0, parsed: 0, failed: 0, ignored: 0, pendiente: 0, lastPostedAt: null };
  for (const r of rows) {
    out.total += r.n;
    if (r.status in out) out[r.status] = r.n;
    if (r.last_post && (!out.lastPostedAt || r.last_post > out.lastPostedAt)) out.lastPostedAt = r.last_post;
  }
  return out;
}
export const failedRaws = (db, limit = 30) =>
  db.query("SELECT * FROM raw_notifications WHERE process_status = 'failed' ORDER BY post_time DESC, id DESC LIMIT ?", [limit]);

/** Único UPDATE permitido por el puente sobre raw_notifications (forma exacta del contrato). */
export const setRawProcessed = (db, id, processedAt, status) =>
  db.exec('UPDATE raw_notifications SET processed_at=?, process_status=? WHERE id=?', [processedAt, status, id]);

/** Movimientos automáticos sin cuenta, con su aviso crudo (para reasignar al crear cuentas). */
export function unmappedMovements(db) {
  return db.query(
    `SELECT m.id AS id, m.raw_id AS raw_id, m.kind AS kind, m.status AS status, r.package AS package, r.sbn_key AS sbn_key,
            r.post_time AS post_time, r.received_at AS received_at, r.title AS title, r.text AS text, r.big_text AS big_text,
            r.sub_text AS sub_text, r.redacted AS redacted
     FROM movements m JOIN raw_notifications r ON r.id = m.raw_id
     WHERE m.account_id IS NULL AND m.status != 'reversed' ORDER BY m.occurred_at, m.id LIMIT 500`);
}

export async function removeUnmappedReason(db, movementId, ts = Date.now()) {
  const items = await db.query('SELECT id, reasons_json FROM review_items WHERE movement_id = ? AND resolved_at IS NULL', [movementId]);
  for (const it of items) {
    const left = JSON.parse(it.reasons_json).filter((x) => x !== 'account_unmapped');
    if (left.length) await db.exec('UPDATE review_items SET reasons_json = ? WHERE id = ?', [JSON.stringify(left), it.id]);
    else await db.exec('UPDATE review_items SET resolved_at = ?, resolution = ? WHERE id = ?', [ts, 'account_assigned', it.id]);
  }
}

export const sameMerchantUncategorized = (db, merchantNorm, limit = 300) =>
  db.query(
    `SELECT id FROM movements WHERE merchant_norm = ? AND category_id IS NULL AND has_splits = 0
       AND kind = 'expense' AND status != 'reversed' LIMIT ?`, [merchantNorm, limit]);

export async function hasUserAccounts(db) {
  const r = await db.query("SELECT COUNT(*) AS n FROM accounts WHERE kind != 'cash' AND archived = 0");
  return r[0].n > 0;
}
export async function rawForDay(db, since) {
  return (await db.query('SELECT COUNT(*) AS n FROM raw_notifications WHERE post_time >= ?', [since]))[0].n;
}
