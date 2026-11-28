import { makeTestDb } from '../helpers/testdb.js';
import * as repo from '../../app/js/db/repo/index.js';
import { createPlanService } from '../../app/js/app/plan-service.js';
import { localMidnight } from '../../app/js/ledger/time.js';

/** Epoch ms de una fecha/hora local (America/Mexico_City). */
export const at = (y, m, d, h = 12, min = 0) => localMidnight(y, m, d) + (h * 60 + min) * 60000;
export const NOW = at(2026, 11, 27, 12, 0);
export const CAT = { comida: 1, restaurantes: 2, super: 3, suscripciones: 7, sueldo: 15 };

export async function setup({ now = NOW } = {}) {
  const t = await makeTestDb();
  const plan = createPlanService(t.db, { clock: () => now });
  return { ...t, plan, repo };
}
export const expense = (db, o) => repo.movements.insertMovement(db, { kind: 'expense', direction: 'out', status: 'confirmed', source: 'manual', ...o });
export const creditCard = (db, o = {}) => repo.accounts.createAccount(db, {
  name: 'BBVA crédito', kind: 'credit', last4: '9999', opening_balance_cents: 0, opening_date: 0,
  credit_limit_cents: 5000000, statement_day: 10, payment_due_day: 30, ...o,
});
