// Mundo sembrado para las pruebas de insights-service: cuentas, categorías, movimientos de 3 meses, metas y deudas.
import { makeTestDb } from '../helpers/testdb.js';
import * as repo from '../../app/js/db/repo/index.js';
import { createInsightsService } from '../../app/js/app/insights-service.js';
import { localMidnight } from '../../app/js/ledger/time.js';

export const at = (y, m, d, h = 12) => localMidnight(y, m, d) + h * 3600000;
export const NOW = at(2026, 11, 27, 12);

export async function world() {
  const t = await makeTestDb();
  const { db } = t;
  const cat = async (n) => (await repo.categories.categoryByName(db, n)).id;
  t.cat = { comida: await cat('Comida'), ocio: await cat('Ocio'), hogar: await cat('Hogar/Renta') };
  t.cash = (await repo.accounts.listAccounts(db)).find((a) => a.kind === 'cash');
  t.debit = await repo.accounts.createAccount(db, { name: 'BBVA débito', kind: 'debit', last4: '1428', opening_balance_cents: 500000, opening_date: at(2026, 8, 1) });
  t.interest = await repo.accounts.createAccount(db, { name: 'Ahorro 15 %', kind: 'savings', opening_balance_cents: 1000000, opening_date: at(2026, 9, 1), manual_balance: 1 });
  t.card = await repo.accounts.createAccount(db, { name: 'TDC', kind: 'credit', last4: '9999', opening_balance_cents: 0, opening_date: at(2026, 8, 1), credit_limit_cents: 3000000, statement_day: 10, payment_due_day: 30 });
  t.svc = createInsightsService(db, { clock: () => NOW });
  t.exp = (cents, when, extra = {}) => repo.movements.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: cents, occurred_at: when, account_id: t.debit.id, ...extra });
  t.inc = (cents, when, type = 'salary', extra = {}) => repo.movements.insertMovement(db, { kind: 'income', direction: 'in', amount_cents: cents, income_type: type, occurred_at: when, account_id: t.debit.id, ...extra });

  // septiembre, octubre y noviembre
  for (const m of [9, 10, 11]) {
    await t.inc(3000000, at(2026, m, 1));
    await t.exp(800000, at(2026, m, 3), { category_id: t.cat.hogar, merchant_norm: 'RENTA' });
    for (let d = 5; d <= 25; d += 5) await t.exp(20000 + m * 100 + d, at(2026, m, d), { category_id: t.cat.comida, merchant_norm: 'OXXO' });
    await t.exp(35000 + m * 1000, at(2026, m, 12), { category_id: t.cat.ocio, merchant_norm: 'CINEPOLIS' });
    await t.exp(30000 + m * 120, at(2026, m, 8), { category_id: t.cat.ocio, merchant_norm: 'SPOTIFY' });
    await t.exp(27000 + m * 90, at(2026, m, 18), { category_id: t.cat.ocio, merchant_norm: 'BOLICHE' });
  }
  await t.exp(9999, at(2026, 11, 14), { merchant_norm: 'TIENDA X' }); // sin categoría
  await t.exp(600000, at(2026, 11, 20), { category_id: t.cat.ocio, merchant_norm: 'VIAJE' }); // gasto inusual en Ocio
  await repo.movements.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: 150000, occurred_at: at(2026, 11, 15), account_id: t.card.id, category_id: t.cat.comida, merchant_norm: 'SUPER' });
  await repo.movements.createTransfer(db, { from_account_id: t.debit.id, to_account_id: t.interest.id, amount_cents: 200000, occurred_at: at(2026, 10, 20), is_saving: true });
  await repo.movements.createTransfer(db, { from_account_id: t.debit.id, to_account_id: t.card.id, amount_cents: 50000, occurred_at: at(2026, 11, 22) });
  return t;
}
