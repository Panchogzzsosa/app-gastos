import { requireInt } from './sql.js';

const CAP_MAX = 1e12;

export async function getBudget(db, categoryId) {
  return (await db.query('SELECT * FROM budgets WHERE category_id = ?', [categoryId]))[0] ?? null;
}

/** Tope por categoría; una fila por categoría (UNIQUE). Reactiva si estaba desactivada. */
export async function upsertBudget(db, { category_id, cap_cents, active = true }) {
  requireInt(category_id, 'category_id', { min: 1 });
  requireInt(cap_cents, 'cap_cents', { min: 1 });
  if (cap_cents > CAP_MAX) throw new RangeError('cap_cents fuera de rango');
  await db.exec(
    `INSERT INTO budgets (category_id, cap_cents, active, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(category_id) DO UPDATE SET cap_cents = excluded.cap_cents, active = excluded.active`,
    [category_id, cap_cents, active ? 1 : 0, Date.now()],
  );
  return getBudget(db, category_id);
}

/** Presupuestos con nombre de categoría. */
export function listBudgets(db, { includeInactive = false } = {}) {
  return db.query(
    `SELECT b.*, c.name AS category_name, c.icon AS category_icon, c.color_token AS category_color
     FROM budgets b JOIN categories c ON c.id = b.category_id
     WHERE (b.active = 1 OR ?) ORDER BY c.sort, b.id LIMIT 500`,
    [includeInactive],
  );
}

export async function deactivateBudget(db, categoryId) {
  await db.exec('UPDATE budgets SET active = 0 WHERE category_id = ?', [categoryId]);
  return getBudget(db, categoryId);
}
