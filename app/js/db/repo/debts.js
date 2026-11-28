import { assertKnown, buildInsert, buildUpdate, requireInt } from './sql.js';

const COLUMNS = ['name', 'balance_cents', 'apr_bps', 'min_payment_cents', 'due_day', 'account_id'];
const UPDATABLE = [...COLUMNS, 'archived'];

function validate(f, partial) {
  if (!partial || f.balance_cents !== undefined) requireInt(f.balance_cents, 'balance_cents', { min: 0 });
  if (f.apr_bps !== undefined) requireInt(f.apr_bps, 'apr_bps', { min: 0 });
  if (f.min_payment_cents !== undefined) requireInt(f.min_payment_cents, 'min_payment_cents', { min: 0 });
  if (f.due_day != null && !(Number.isInteger(f.due_day) && f.due_day >= 1 && f.due_day <= 31)) {
    throw new RangeError('due_day debe estar entre 1 y 31');
  }
}

export async function getDebt(db, id) {
  return (await db.query('SELECT * FROM debts WHERE id = ?', [id]))[0] ?? null;
}

export async function createDebt(db, fields, { now = Date.now() } = {}) {
  assertKnown(fields, COLUMNS, 'createDebt');
  if (!fields.name) throw new TypeError('createDebt: name obligatorio');
  validate(fields, false);
  const { sql, params } = buildInsert('debts', [...COLUMNS, 'created_at'], { ...fields, created_at: now });
  const { lastId } = await db.exec(sql, params);
  return getDebt(db, lastId);
}

export async function updateDebt(db, id, fields) {
  assertKnown(fields, UPDATABLE, 'updateDebt');
  validate(fields, true);
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (entries.length) {
    const { sql, params } = buildUpdate('debts', entries, id);
    await db.exec(sql, params);
  }
  return getDebt(db, id);
}

export const archiveDebt = (db, id, archived = true) => updateDebt(db, id, { archived });

export function listDebts(db, { includeArchived = false, limit = 100, offset = 0 } = {}) {
  return db.query(
    'SELECT * FROM debts WHERE (archived = 0 OR ?) ORDER BY archived, id LIMIT ? OFFSET ?',
    [includeArchived, Math.min(Math.max(limit, 1), 200), Math.max(offset, 0)],
  );
}

export async function deleteDebt(db, id) {
  await db.exec('DELETE FROM debts WHERE id = ?', [id]);
}
