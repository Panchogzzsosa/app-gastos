import { assertKnown, buildInsert, buildUpdate, requireInt } from './sql.js';

const COLUMNS = ['name', 'target_cents', 'target_date', 'account_id'];
const UPDATABLE = [...COLUMNS, 'archived'];

export async function getGoal(db, id) {
  return (await db.query('SELECT * FROM goals WHERE id = ?', [id]))[0] ?? null;
}

export async function createGoal(db, fields, { now = Date.now() } = {}) {
  assertKnown(fields, COLUMNS, 'createGoal');
  if (!fields.name) throw new TypeError('createGoal: name obligatorio');
  requireInt(fields.target_cents, 'target_cents', { min: 1 });
  const { sql, params } = buildInsert('goals', [...COLUMNS, 'created_at'], { ...fields, created_at: now });
  const { lastId } = await db.exec(sql, params);
  return getGoal(db, lastId);
}

export async function updateGoal(db, id, fields) {
  assertKnown(fields, UPDATABLE, 'updateGoal');
  if (fields.target_cents !== undefined) requireInt(fields.target_cents, 'target_cents', { min: 1 });
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (entries.length) {
    const { sql, params } = buildUpdate('goals', entries, id);
    await db.exec(sql, params);
  }
  return getGoal(db, id);
}

export const archiveGoal = (db, id, archived = true) => updateGoal(db, id, { archived });

export function listGoals(db, { includeArchived = false, limit = 100, offset = 0 } = {}) {
  return db.query(
    'SELECT * FROM goals WHERE (archived = 0 OR ?) ORDER BY archived, id LIMIT ? OFFSET ?',
    [includeArchived, Math.min(Math.max(limit, 1), 200), Math.max(offset, 0)],
  );
}

export async function deleteGoal(db, id) {
  await db.exec('DELETE FROM goals WHERE id = ?', [id]); // goal_contributions cae en cascada
}

/**
 * Aporta (positivo) o retira (negativo) y actualiza saved_cents en la misma transacción.
 * Un retiro no puede dejar el ahorro bajo cero.
 */
export async function contribute(db, goalId, { amount_cents, ts = Date.now(), movement_id = null }) {
  requireInt(amount_cents, 'amount_cents');
  if (amount_cents === 0) throw new RangeError('amount_cents no puede ser 0');
  const goal = await getGoal(db, goalId);
  if (!goal) throw new Error(`meta ${goalId} no existe`);
  if (goal.archived) throw new Error('la meta está archivada');
  if (goal.saved_cents + amount_cents < 0) throw new RangeError('el retiro excede lo ahorrado');
  await db.transaction([
    {
      sql: 'INSERT INTO goal_contributions (goal_id, amount_cents, ts, movement_id) VALUES (?, ?, ?, ?)',
      params: [goalId, amount_cents, ts, movement_id],
    },
    { sql: 'UPDATE goals SET saved_cents = saved_cents + ? WHERE id = ?', params: [amount_cents, goalId] },
  ]);
  return getGoal(db, goalId);
}

export function listContributions(db, goalId, { limit = 100, offset = 0 } = {}) {
  return db.query(
    'SELECT * FROM goal_contributions WHERE goal_id = ? ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?',
    [goalId, Math.min(Math.max(limit, 1), 500), Math.max(offset, 0)],
  );
}
