// Listados para las vistas: por día y búsqueda de texto. Siempre paginados (tope 500 / 200).
import { dayKey, startOfDay } from './dates.js';
import { whereFor } from './movements.js';
import { likePattern } from './sql.js';

const clampLimit = (n, max) => Math.min(Math.max(Number.isFinite(n) ? n : 50, 1), max);

async function attachSplits(db, rows) {
  const ids = rows.filter((r) => r.has_splits).map((r) => r.id);
  const bySplit = new Map();
  if (ids.length) {
    const splits = await db.query(
      `SELECT * FROM movement_splits WHERE movement_id IN (${ids.map(() => '?').join(', ')}) ORDER BY id`,
      ids,
    );
    for (const s of splits) (bySplit.get(s.movement_id) ?? bySplit.set(s.movement_id, []).get(s.movement_id)).push(s);
  }
  return rows.map((r) => (r.has_splits ? { ...r, splits: bySplit.get(r.id) ?? [] } : r));
}

/**
 * Movimientos agrupados por día local (más reciente primero). Acepta los filtros de listMovements
 * (accountId, categoryId, kind, status, ...). Paginación por movimiento: limit máx. 500, offset.
 * @returns {{days: Array<{date, day_start, movements, out_cents, in_cents}>, hasMore:boolean, nextOffset:number}}
 */
export async function listMovementsByDay(db, filters = {}) {
  const limit = clampLimit(filters.limit, 500);
  const offset = Math.max(filters.offset ?? 0, 0);
  const { where, params } = whereFor(filters);
  const rows = await db.query(
    `SELECT m.* FROM movements m ${where} ORDER BY m.occurred_at DESC, m.id DESC LIMIT ? OFFSET ?`,
    [...params, limit + 1, offset],
  );
  const hasMore = rows.length > limit;
  const page = await attachSplits(db, rows.slice(0, limit));
  const days = [];
  for (const m of page) {
    const date = dayKey(m.occurred_at);
    let d = days[days.length - 1];
    if (!d || d.date !== date) {
      d = { date, day_start: startOfDay(m.occurred_at), movements: [], out_cents: 0, in_cents: 0 };
      days.push(d);
    }
    d.movements.push(m);
    if (m.status === 'reversed' || m.kind === 'transfer' || m.kind === 'card_payment') continue;
    if (m.direction === 'out') d.out_cents += m.amount_cents;
    else d.in_cents += m.amount_cents;
  }
  return { days, hasMore, nextOffset: offset + page.length };
}

const MAX_TOKENS = 8;

/**
 * Búsqueda por texto: cada palabra debe aparecer en comercio, descripción, notas o nombre de categoría;
 * una palabra numérica (p. ej. "250" o "250.50") también coincide con el monto exacto.
 * Filtros extra: from, to, accountId, status, kind. limit máx. 200.
 * @returns {{items:Array, hasMore:boolean, nextOffset:number}}
 */
export async function searchMovements(db, { text, limit = 50, offset = 0, ...filters } = {}) {
  const tokens = String(text ?? '').trim().split(/\s+/).filter(Boolean).slice(0, MAX_TOKENS).map((t) => t.slice(0, 64));
  if (!tokens.length) return { items: [], hasMore: false, nextOffset: offset };
  const { where: base, params: baseParams } = whereFor({ ...filters, text: undefined });
  const conds = base ? [base.replace(/^WHERE /, '')] : [];
  const params = [...baseParams];
  for (const t of tokens) {
    const pat = likePattern(t);
    const ors = [
      "m.merchant_raw LIKE ? ESCAPE '\\'", "m.merchant_norm LIKE ? ESCAPE '\\'",
      "m.description LIKE ? ESCAPE '\\'", "m.notes LIKE ? ESCAPE '\\'",
      "EXISTS (SELECT 1 FROM categories c WHERE c.id = m.category_id AND c.name LIKE ? ESCAPE '\\')",
    ];
    params.push(pat, pat, pat, pat, pat);
    if (/^\d{1,10}(\.\d{1,2})?$/.test(t)) {
      ors.push('m.amount_cents = ?');
      params.push(Math.round(Number(t) * 100));
    }
    conds.push(`(${ors.join(' OR ')})`);
  }
  const lim = clampLimit(limit, 200);
  const off = Math.max(offset, 0);
  const rows = await db.query(
    `SELECT m.* FROM movements m WHERE ${conds.join(' AND ')} ORDER BY m.occurred_at DESC, m.id DESC LIMIT ? OFFSET ?`,
    [...params, lim + 1, off],
  );
  const items = rows.slice(0, lim);
  return { items, hasMore: rows.length > lim, nextOffset: off + items.length };
}
