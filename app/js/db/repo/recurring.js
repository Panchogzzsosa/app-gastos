import { assertKnown, buildInsert, buildUpdate, requireInt } from './sql.js';
import { addMonthsYM, dateInMonth, addLocalDays, startOfLocalDay, localParts } from '../../ledger/time.js';

const COLUMNS = [
  'name', 'kind', 'amount_cents', 'amount_kind', 'frequency', 'anchor_date', 'next_due',
  'account_id', 'category_id', 'merchant_norm', 'active', 'source',
];
const MONTH_STEP = { monthly: 1, bimonthly: 2, yearly: 12 };
const DAY_STEP = { weekly: 7, biweekly: 14 };

/**
 * Fechas de cobro en [from, to) de un recurrente, a partir de `next_due` (inclusive).
 * Mensual/bimestral/anual conservan el día del ancla ajustado a fin de mes (31 -> 28/29/30), sin acumular
 * deriva; semanal/quincenal suman 7/14 días. `limit` protege contra rangos enormes.
 */
export function recurringOccurrences(rec, from, to, { limit = 400 } = {}) {
  const out = [];
  const start = Math.max(from, startOfLocalDay(rec.next_due));
  if (DAY_STEP[rec.frequency]) {
    const step = DAY_STEP[rec.frequency];
    let at = startOfLocalDay(rec.next_due);
    for (let g = 0; at < to && g < 5000 && out.length < limit; g++, at = addLocalDays(at, step)) {
      if (at >= start) out.push(at);
    }
    return out;
  }
  const step = MONTH_STEP[rec.frequency];
  if (!step) throw new RangeError(`frecuencia inválida: ${rec.frequency}`);
  const anchorDay = localParts(rec.anchor_date).d;
  const base = localParts(rec.next_due);
  for (let k = 0; out.length < limit && k < 5000; k++) {
    const t = addMonthsYM(base.y, base.m, k * step);
    const at = dateInMonth(t.y, t.m, anchorDay);
    if (at >= to) break;
    if (at >= start) out.push(at);
  }
  return out;
}

/** Primer cobro estrictamente posterior a `after` según ancla y frecuencia. */
export function nextDueAfter(rec, after) {
  const probe = { ...rec, next_due: Math.min(rec.next_due, after) };
  const horizon = addLocalDays(after, 800);
  return recurringOccurrences(probe, after + 1, horizon, { limit: 1 })[0] ?? null;
}

export async function getRecurring(db, id) {
  return (await db.query('SELECT * FROM recurring WHERE id = ?', [id]))[0] ?? null;
}

function validate(f, partial) {
  if (!partial || f.amount_cents !== undefined) requireInt(f.amount_cents, 'amount_cents', { min: 1 });
  if (!partial || f.anchor_date !== undefined) requireInt(f.anchor_date, 'anchor_date');
  if (f.next_due !== undefined) requireInt(f.next_due, 'next_due');
  if (!partial && !f.name) throw new TypeError('recurring: name obligatorio');
}

export async function createRecurring(db, fields, { now = Date.now() } = {}) {
  assertKnown(fields, COLUMNS, 'createRecurring');
  validate(fields, false);
  const f = { ...fields, created_at: now };
  if (f.next_due === undefined) {
    // Primer cobro: el ancla si aún no pasa; si no, el siguiente en el calendario.
    const probe = { ...f, next_due: f.anchor_date };
    f.next_due = f.anchor_date >= startOfLocalDay(now) ? f.anchor_date : nextDueAfter(probe, startOfLocalDay(now) - 1);
  }
  const { sql, params } = buildInsert('recurring', [...COLUMNS, 'created_at'], f);
  const { lastId } = await db.exec(sql, params);
  return getRecurring(db, lastId);
}

export async function updateRecurring(db, id, fields) {
  assertKnown(fields, COLUMNS, 'updateRecurring');
  validate(fields, true);
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (entries.length) {
    const { sql, params } = buildUpdate('recurring', entries, id);
    await db.exec(sql, params);
  }
  return getRecurring(db, id);
}

export async function deleteRecurring(db, id) {
  // Los movimientos conservan su historia; solo se suelta el vínculo.
  await db.transaction([
    { sql: 'UPDATE movements SET recurring_id = NULL WHERE recurring_id = ?', params: [id] },
    { sql: 'DELETE FROM recurring WHERE id = ?', params: [id] },
  ]);
}

export const setRecurringActive = (db, id, active) => updateRecurring(db, id, { active: active ? 1 : 0 });

/** Lista paginada (límite máx. 200). Filtros: activeOnly (def. true), kind. */
export function listRecurring(db, { activeOnly = true, kind = null, limit = 100, offset = 0 } = {}) {
  return db.query(
    `SELECT * FROM recurring WHERE (active = 1 OR ?) AND (? IS NULL OR kind = ?)
     ORDER BY next_due, id LIMIT ? OFFSET ?`,
    [!activeOnly, kind, kind, Math.min(Math.max(limit, 1), 200), Math.max(offset, 0)],
  );
}

export const listActiveRecurring = (db, opts = {}) => listRecurring(db, { ...opts, activeOnly: true });

/** Marca el cobro como ocurrido: next_due pasa al siguiente periodo (estrictamente posterior). */
export async function markCharged(db, id) {
  const rec = await getRecurring(db, id);
  if (!rec) throw new Error(`recurrente ${id} no existe`);
  const next = nextDueAfter(rec, rec.next_due);
  if (next == null) throw new Error('no se pudo calcular el siguiente cobro');
  await db.exec('UPDATE recurring SET next_due = ? WHERE id = ?', [next, id]);
  return getRecurring(db, id);
}

export async function setNextDue(db, id, nextDue) {
  requireInt(nextDue, 'next_due');
  await db.exec('UPDATE recurring SET next_due = ? WHERE id = ?', [nextDue, id]);
  return getRecurring(db, id);
}
