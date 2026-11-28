// Ayudantes de las pruebas de respaldo: base con datos variados y volcado comparable.
import { makeTestDb } from '../helpers/testdb.js';
import { TABLES } from '../../app/js/backup/spec.js';

export const T0 = Date.UTC(2026, 10, 1, 18, 0, 0);

async function ins(db, table, row) {
  const cols = Object.keys(row);
  return db.exec(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => row[c]));
}

/** Base migrada con un conjunto representativo de datos (todas las tablas de JS con filas). */
export async function seededDb() {
  const t = await makeTestDb();
  const { db } = t;
  // El seed trae "Efectivo" (id 1) y categorías 1..17.
  await ins(db, 'accounts', { id: 2, name: 'BBVA débito', kind: 'debit', bank: 'bbva', last4: '1428', opening_balance_cents: 500000, opening_date: T0 - 86400000 * 30, created_at: T0 });
  await ins(db, 'accounts', { id: 3, name: 'BBVA crédito', kind: 'credit', bank: 'bbva', last4: '9999', opening_balance_cents: -120000, opening_date: T0 - 86400000 * 30, credit_limit_cents: 3000000, statement_day: 10, payment_due_day: 30, created_at: T0 });
  await ins(db, 'account_aliases', { account_id: 2, bank: 'bbva', last4: '51428', label: 'alias' });
  await ins(db, 'categories', { id: 100, name: 'Mascotas', kind: 'expense', parent_id: 1, icon: 'paw', color_token: 'cat-3', system: 0, archived: 0, sort: 50 });
  await ins(db, 'categories', { id: 99, name: 'Hija', kind: 'expense', parent_id: 100, sort: 51 }); // hija con id menor que su padre (prueba de orden)
  const mv = (id, o) => ins(db, 'movements', {
    id, kind: 'expense', status: 'confirmed', account_id: 2, direction: 'out', amount_cents: 10000, category_id: 1,
    merchant_raw: `Comercio ${id}`, merchant_norm: `comercio ${id}`, occurred_at: T0 + id * 3600000, captured_at: T0 + id * 3600000,
    source: 'manual', created_at: T0, updated_at: T0, ...o,
  });
  await mv(1, { amount_cents: 12345, merchant_raw: '=HYPERLINK("http://x")', notes: 'a, "b"\nc' });
  await mv(2, { kind: 'income', direction: 'in', amount_cents: 2500000, category_id: 15, income_type: 'salary', merchant_raw: 'Nómina', description: '+cmd|calc' });
  await mv(3, { kind: 'transfer', direction: 'out', amount_cents: 50000, category_id: null, transfer_group_id: 'g1' });
  await mv(4, { kind: 'transfer', direction: 'in', account_id: 3, amount_cents: 50000, category_id: null, transfer_group_id: 'g1' });
  await mv(5, { amount_cents: 9999, has_splits: 1, category_id: null, merchant_raw: '@suma', status: 'pending' });
  await ins(db, 'movement_splits', { movement_id: 5, category_id: 3, amount_cents: 6000, note: 'súper' });
  await ins(db, 'movement_splits', { movement_id: 5, category_id: 2, amount_cents: 3999, note: null });
  await mv(6, { kind: 'refund', direction: 'in', amount_cents: 3000, refund_of: 1, category_id: 1, status: 'confirmed' });
  await mv(7, { amount_cents: 77777, original_currency: 'USD', original_amount_cents: 4000, notice_kind: 'CARGO_TARJETA', confidence: 0.85, source: 'notification' });
  await ins(db, 'tags', { id: 1, name: 'viaje' });
  await ins(db, 'tags', { id: 2, name: '-neg' });
  await ins(db, 'movement_tags', { movement_id: 1, tag_id: 1 });
  await ins(db, 'movement_tags', { movement_id: 1, tag_id: 2 });
  await ins(db, 'movement_history', { movement_id: 1, ts: T0, field: 'category_id', old_value: '2', new_value: '1', actor: 'user' });
  await ins(db, 'rules', { priority: 10, enabled: 1, match_json: '{"merchant":"oxxo"}', action_json: '{"category_id":3}', source: 'learned', hits: 4, last_hit_at: T0, created_at: T0 });
  await ins(db, 'review_items', { movement_id: 7, reasons_json: '["low_confidence"]', opened_at: T0 });
  await ins(db, 'budgets', { category_id: 3, cap_cents: 500000, active: 1, created_at: T0 });
  await ins(db, 'recurring', { name: 'Netflix', kind: 'subscription', amount_cents: 21900, frequency: 'monthly', anchor_date: T0, next_due: T0 + 86400000 * 5, account_id: 3, category_id: 7, created_at: T0 });
  await ins(db, 'installment_plans', { account_id: 3, merchant: 'Pantalla', total_cents: 1200000, months: 12, start_date: T0, mode: 'monthly', movement_id: 7, created_at: T0 });
  await ins(db, 'goals', { id: 1, name: 'Viaje', target_cents: 3000000, saved_cents: 100000, target_date: T0 + 86400000 * 200, account_id: 2, created_at: T0 });
  await ins(db, 'goal_contributions', { goal_id: 1, amount_cents: 100000, ts: T0, movement_id: 3 });
  await ins(db, 'debts', { name: 'Préstamo', balance_cents: 450000, apr_bps: 3600, min_payment_cents: 15000, due_day: 15, account_id: 3, created_at: T0 });
  await db.exec('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['theme', '"light"']);
  return t;
}

/** Volcado normalizado de todas las tablas de JS (para comparar dos bases). */
export async function dump(db) {
  const out = {};
  for (const [name, spec] of Object.entries(TABLES)) {
    out[name] = await db.query(`SELECT * FROM ${name} ORDER BY ${spec.order}`);
  }
  return out;
}

/** Saldos por cuenta y totales por tipo/sentido (números que el usuario ve). */
export async function ledgerNumbers(db) {
  const balances = await db.query(`
    SELECT a.id, a.opening_balance_cents + COALESCE(SUM(CASE WHEN m.status IN ('confirmed','pending') AND m.occurred_at >= a.opening_date
      THEN (CASE m.direction WHEN 'in' THEN m.amount_cents ELSE -m.amount_cents END) END), 0) AS balance
    FROM accounts a LEFT JOIN movements m ON m.account_id = a.id GROUP BY a.id ORDER BY a.id`);
  const totals = await db.query('SELECT kind, direction, COUNT(*) AS n, SUM(amount_cents) AS total FROM movements GROUP BY kind, direction ORDER BY kind, direction');
  return { balances, totals };
}
