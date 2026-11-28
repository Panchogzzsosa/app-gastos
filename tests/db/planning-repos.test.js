import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import * as repo from '../../app/js/db/repo/index.js';
import { localMidnight, localParts } from '../../app/js/ledger/time.js';

const D = (y, m, d) => localMidnight(y, m, d);
const ymd = (ms) => { const p = localParts(ms); return [p.y, p.m, p.d]; };
const rec = (over = {}) => ({ name: 'Netflix', kind: 'subscription', amount_cents: 19900, frequency: 'monthly', anchor_date: D(2026, 1, 31), ...over });

test('budgets: upsert por categoría, listar y desactivar', async () => {
  const { db } = await makeTestDb();
  const b1 = await repo.budgets.upsertBudget(db, { category_id: 1, cap_cents: 300000 });
  const b2 = await repo.budgets.upsertBudget(db, { category_id: 1, cap_cents: 450000 });
  assert.equal(b1.id, b2.id);
  assert.equal(b2.cap_cents, 450000);
  await repo.budgets.upsertBudget(db, { category_id: 2, cap_cents: 100000 });
  const list = await repo.budgets.listBudgets(db);
  assert.deepEqual(list.map((b) => b.category_id), [1, 2]);
  assert.ok(list[0].category_name);
  await repo.budgets.deactivateBudget(db, 1);
  assert.deepEqual((await repo.budgets.listBudgets(db)).map((b) => b.category_id), [2]);
  assert.equal((await repo.budgets.listBudgets(db, { includeInactive: true })).length, 2);
  assert.equal((await repo.budgets.upsertBudget(db, { category_id: 1, cap_cents: 5 })).active, 1, 'reactiva');
  await assert.rejects(repo.budgets.upsertBudget(db, { category_id: 1, cap_cents: 0 }), RangeError);
  await assert.rejects(repo.budgets.upsertBudget(db, { category_id: 1, cap_cents: 10.5 }), RangeError);
  await assert.rejects(repo.budgets.upsertBudget(db, { category_id: 9999, cap_cents: 10 }), /constraint|FOREIGN/i);
});

test('recurring: CRUD, validación y listado de activos', async () => {
  const { db } = await makeTestDb();
  const now = D(2026, 3, 10);
  const r = await repo.recurring.createRecurring(db, rec(), { now });
  assert.equal(r.next_due, D(2026, 3, 31), 'primer cobro: siguiente ocurrencia del ancla');
  const future = await repo.recurring.createRecurring(db, rec({ name: 'Gym', anchor_date: D(2026, 4, 5) }), { now });
  assert.equal(future.next_due, D(2026, 4, 5));
  await repo.recurring.createRecurring(db, rec({ name: 'Sueldo', kind: 'income', frequency: 'biweekly', anchor_date: D(2026, 3, 13) }), { now });
  assert.equal((await repo.recurring.listActiveRecurring(db)).length, 3);
  await repo.recurring.setRecurringActive(db, future.id, false);
  assert.deepEqual((await repo.recurring.listActiveRecurring(db)).map((x) => x.name).sort(), ['Netflix', 'Sueldo']);
  assert.equal((await repo.recurring.listRecurring(db, { activeOnly: false })).length, 3);
  assert.equal((await repo.recurring.listRecurring(db, { kind: 'income' })).length, 1);
  assert.equal((await repo.recurring.listRecurring(db, { limit: 1 })).length, 1);
  const up = await repo.recurring.updateRecurring(db, r.id, { amount_cents: 24900, amount_kind: 'estimated' });
  assert.equal(up.amount_cents, 24900);
  await assert.rejects(repo.recurring.createRecurring(db, rec({ amount_cents: 0 })), RangeError);
  await assert.rejects(repo.recurring.createRecurring(db, rec({ foo: 1 })), TypeError);
  await assert.rejects(repo.recurring.createRecurring(db, rec({ frequency: 'daily' })));
  const m = await repo.movements.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: 100, occurred_at: now, recurring_id: r.id });
  await repo.recurring.deleteRecurring(db, r.id);
  assert.equal(await repo.recurring.getRecurring(db, r.id), null);
  assert.equal((await repo.movements.getMovement(db, m.id)).recurring_id, null);
});

test('recurring: markCharged avanza respetando fin de mes sin deriva (ancla 31)', async () => {
  const { db } = await makeTestDb();
  let r = await repo.recurring.createRecurring(db, rec({ anchor_date: D(2026, 1, 31) }), { now: D(2026, 1, 20) });
  const seen = [];
  for (let i = 0; i < 5; i++) {
    seen.push(ymd(r.next_due));
    r = await repo.recurring.markCharged(db, r.id);
  }
  assert.deepEqual(seen, [[2026, 1, 31], [2026, 2, 28], [2026, 3, 31], [2026, 4, 30], [2026, 5, 31]]);
});

test('recurringOccurrences: frecuencias y fines de mes 29/30/31', () => {
  const o = (frequency, anchor, nextDue, from, to) =>
    repo.recurring.recurringOccurrences({ frequency, anchor_date: anchor, next_due: nextDue }, from, to).map(ymd);
  assert.deepEqual(o('weekly', D(2026, 3, 2), D(2026, 3, 2), D(2026, 3, 1), D(2026, 3, 24)), [[2026, 3, 2], [2026, 3, 9], [2026, 3, 16], [2026, 3, 23]]);
  assert.deepEqual(o('biweekly', D(2026, 3, 2), D(2026, 3, 2), D(2026, 3, 1), D(2026, 4, 10)), [[2026, 3, 2], [2026, 3, 16], [2026, 3, 30]]);
  // 31: ene -> feb 28 -> mar 31
  assert.deepEqual(o('monthly', D(2026, 1, 31), D(2026, 1, 31), D(2026, 1, 1), D(2026, 4, 1)), [[2026, 1, 31], [2026, 2, 28], [2026, 3, 31]]);
  // 30: feb 28, mar 30
  assert.deepEqual(o('monthly', D(2026, 1, 30), D(2026, 1, 30), D(2026, 1, 1), D(2026, 4, 1)), [[2026, 1, 30], [2026, 2, 28], [2026, 3, 30]]);
  // 29 en año bisiesto (2028) y no bisiesto
  assert.deepEqual(o('monthly', D(2028, 1, 29), D(2028, 1, 29), D(2028, 1, 1), D(2028, 4, 1)), [[2028, 1, 29], [2028, 2, 29], [2028, 3, 29]]);
  assert.deepEqual(o('monthly', D(2027, 1, 29), D(2027, 1, 29), D(2027, 1, 1), D(2027, 4, 1)), [[2027, 1, 29], [2027, 2, 28], [2027, 3, 29]]);
  // bimestral y anual (29 feb)
  assert.deepEqual(o('bimonthly', D(2026, 1, 31), D(2026, 1, 31), D(2026, 1, 1), D(2026, 8, 1)), [[2026, 1, 31], [2026, 3, 31], [2026, 5, 31], [2026, 7, 31]]);
  assert.deepEqual(o('yearly', D(2028, 2, 29), D(2028, 2, 29), D(2028, 1, 1), D(2032, 1, 1)), [[2028, 2, 29], [2029, 2, 28], [2030, 2, 28], [2031, 2, 28]]);
  // from posterior al next_due: solo lo que cae dentro del rango
  assert.deepEqual(o('monthly', D(2026, 1, 15), D(2026, 1, 15), D(2026, 3, 1), D(2026, 4, 1)), [[2026, 3, 15]]);
  // next_due futuro: nada antes de él
  assert.deepEqual(o('monthly', D(2026, 6, 15), D(2026, 6, 15), D(2026, 1, 1), D(2026, 7, 1)), [[2026, 6, 15]]);
});

test('installmentPlans: crear ligado a movimiento, listar y mensualidades pagadas', async () => {
  const { db } = await makeTestDb();
  const [card] = await Promise.all([
    repo.accounts.createAccount(db, { name: 'BBVA Azul', kind: 'credit', opening_balance_cents: 0, opening_date: D(2025, 1, 1), statement_day: 10, payment_due_day: 30, credit_limit_cents: 5000000 }),
  ]);
  const purchase = await repo.movements.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: 1200000, account_id: card.id, occurred_at: D(2026, 1, 5) + 3600000, merchant_norm: 'liverpool' });
  const plan = await repo.installmentPlans.createPlanForMovement(db, purchase.id, { months: 12, mode: 'monthly' });
  assert.equal(plan.total_cents, 1200000);
  assert.equal(plan.merchant, 'liverpool');
  assert.equal(plan.account_id, card.id);
  assert.equal((await repo.movements.getMovement(db, purchase.id)).installment_plan_id, plan.id);
  await assert.rejects(repo.installmentPlans.createPlanForMovement(db, purchase.id, { months: 6 }), /constraint|UNIQUE/i);
  assert.equal((await repo.installmentPlans.listPlansByAccount(db, card.id)).length, 1);
  assert.equal((await repo.installmentPlans.listPlans(db, { mode: 'total_now' })).length, 0);

  // Corte día 10: 1ª mensualidad se factura 10-ene (límite 30-ene); al 15-mar van 3 facturadas y 2 pagadas.
  const p = await repo.installmentPlans.installmentProgress(db, plan.id, { now: D(2026, 3, 15) });
  assert.equal(p.billedCount, 3);
  assert.equal(p.paidCount, 2);
  assert.equal(p.pendingCount, 9);
  assert.equal(p.paidCents + (p.billedCents - p.paidCents) + p.pendingCents, 1200000);
  assert.equal(p.billedCents + p.pendingCents, 1200000);
  await assert.rejects(repo.installmentPlans.createPlanForMovement(db, 99999, { months: 3 }), /no existe/);
  const noAcc = await repo.movements.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: 100, occurred_at: 1 });
  await assert.rejects(repo.installmentPlans.createPlanForMovement(db, noAcc.id, { months: 3 }), /cuenta/);
  await assert.rejects(repo.installmentPlans.createPlanForMovement(db, noAcc.id, { months: 1 }));
  await repo.installmentPlans.deletePlan(db, plan.id);
  assert.equal((await repo.movements.getMovement(db, purchase.id)).installment_plan_id, null);
});

test('installmentPlans: sin ciclo de corte cae a mensualidades por mes', async () => {
  const { db } = await makeTestDb();
  const acc = await repo.accounts.createAccount(db, { name: 'Tarjeta', kind: 'credit', opening_date: 0 });
  const plan = await repo.installmentPlans.createPlan(db, { account_id: acc.id, total_cents: 1000, months: 3, start_date: D(2026, 1, 15), mode: 'monthly' });
  const p = await repo.installmentPlans.installmentProgress(db, plan.id, { now: D(2026, 2, 20) });
  assert.equal(p.paidCount, 2);
  assert.equal(p.billedCents + p.pendingCents, 1000);
  assert.deepEqual(p.schedule.map((s) => s.amountCents), [334, 333, 333]);
});

test('goals: CRUD, aportar en transacción, retiros, archivar', async () => {
  const { db } = await makeTestDb();
  const g = await repo.goals.createGoal(db, { name: 'Viaje', target_cents: 1000000 });
  assert.equal(g.saved_cents, 0);
  let r = await repo.goals.contribute(db, g.id, { amount_cents: 250000, ts: 10 });
  r = await repo.goals.contribute(db, g.id, { amount_cents: 100000, ts: 20 });
  assert.equal(r.saved_cents, 350000);
  r = await repo.goals.contribute(db, g.id, { amount_cents: -50000, ts: 30 });
  assert.equal(r.saved_cents, 300000);
  const hist = await repo.goals.listContributions(db, g.id);
  assert.deepEqual(hist.map((h) => h.amount_cents), [-50000, 100000, 250000]);
  assert.equal(hist.reduce((s, h) => s + h.amount_cents, 0), r.saved_cents);
  await assert.rejects(repo.goals.contribute(db, g.id, { amount_cents: -999999 }), RangeError);
  await assert.rejects(repo.goals.contribute(db, g.id, { amount_cents: 0 }), RangeError);
  await assert.rejects(repo.goals.contribute(db, 777, { amount_cents: 5 }), /no existe/);
  assert.equal((await repo.goals.getGoal(db, g.id)).saved_cents, 300000);
  // Atomicidad: un movement_id inexistente rompe la FK y no debe actualizar saved_cents.
  await assert.rejects(repo.goals.contribute(db, g.id, { amount_cents: 5, movement_id: 424242 }));
  assert.equal((await repo.goals.getGoal(db, g.id)).saved_cents, 300000);
  assert.equal((await repo.goals.listContributions(db, g.id)).length, 3);
  await repo.goals.updateGoal(db, g.id, { name: 'Viaje a Japón', target_cents: 2000000 });
  await repo.goals.archiveGoal(db, g.id);
  assert.equal((await repo.goals.listGoals(db)).length, 0);
  assert.equal((await repo.goals.listGoals(db, { includeArchived: true })).length, 1);
  await assert.rejects(repo.goals.contribute(db, g.id, { amount_cents: 5 }), /archivada/);
  await repo.goals.deleteGoal(db, g.id);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM goal_contributions'))[0].n, 0, 'cascada');
});

test('debts: CRUD con validación', async () => {
  const { db } = await makeTestDb();
  const d = await repo.debts.createDebt(db, { name: 'Préstamo', balance_cents: 500000, apr_bps: 2400, min_payment_cents: 25000, due_day: 15 });
  assert.equal(d.apr_bps, 2400);
  const u = await repo.debts.updateDebt(db, d.id, { balance_cents: 450000 });
  assert.equal(u.balance_cents, 450000);
  await assert.rejects(repo.debts.createDebt(db, { name: 'x', balance_cents: -1 }), RangeError);
  await assert.rejects(repo.debts.createDebt(db, { name: 'x', balance_cents: 1, due_day: 40 }), RangeError);
  await repo.debts.archiveDebt(db, d.id);
  assert.equal((await repo.debts.listDebts(db)).length, 0);
  assert.equal((await repo.debts.listDebts(db, { includeArchived: true })).length, 1);
  await repo.debts.deleteDebt(db, d.id);
  assert.equal((await repo.debts.listDebts(db, { includeArchived: true })).length, 0);
});
