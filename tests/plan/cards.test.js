import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, creditCard, expense, at } from './helpers.js';

test('tarjetas: ciclo, corte, límite de pago, disponible y estado', async () => {
  const { plan, db } = await setup();
  const card = await creditCard(db);
  await expense(db, { account_id: card.id, amount_cents: 100000, occurred_at: at(2026, 10, 20) });
  await expense(db, { account_id: card.id, amount_cents: 30000, occurred_at: at(2026, 11, 12) }); // posterior al corte
  const { cards, totals } = await plan.loadCards();
  const c = cards[0];
  assert.equal(c.debtCents, 130000);
  assert.equal(c.availableCents, 5000000 - 130000);
  assert.equal(c.cycle.lastCut, at(2026, 11, 10, 0));
  assert.equal(c.cycle.nextCut, at(2026, 12, 10, 0));
  assert.equal(c.cycle.dueDate, at(2026, 11, 30, 0));
  assert.equal(c.cycle.daysToDue, 3);
  assert.equal(c.cycle.statementCents, 100000);
  assert.equal(c.cycle.noInterestPaymentCents, 100000);
  assert.equal(c.cycle.minPaymentCents, 5000);
  assert.equal(c.status, 'due_soon');
  assert.equal(totals.noInterestCents, 100000);
  const cal = await plan.loadCalendar();
  assert.ok(cal.days.find((d) => d.day === 30).events.some((e) => e.type === 'card_payment' && e.amountCents === 100000));
});

test('tarjetas: sin corte configurado -> estado setup, sin ciclo', async () => {
  const { plan, db } = await setup();
  await creditCard(db, { statement_day: null, payment_due_day: null });
  const c = (await plan.loadCards()).cards[0];
  assert.equal(c.cycle, null);
  assert.equal(c.status, 'setup');
  assert.equal((await plan.loadCards()).totals.noInterestCents, 0);
});

test('MSI: sin doble conteo entre deuda, estado y mensualidades; modo por plan', async () => {
  const { plan, db } = await setup();
  const card = await creditCard(db);
  const buy = await expense(db, { account_id: card.id, amount_cents: 1200000, merchant_norm: 'LIVERPOOL', occurred_at: at(2026, 11, 5) });
  const p = await plan.createPlanFromMovement(buy.id, { months: 12, mode: 'total_now' });
  assert.equal(p.monthlyCents, 100000);
  let c = (await plan.loadCardDetail(card.id));
  assert.equal(c.debtCents, 1200000, 'la deuda ya incluye la compra completa');
  assert.equal(c.cycle.statementCents, 100000, 'el estado solo trae la 1a mensualidad facturada');
  assert.equal(c.msi.pendingCount, 11);
  assert.equal(c.msi.pendingCents, 1100000);
  assert.equal(c.plans[0].billedCount, 1);
  assert.equal(c.plans[0].schedule.reduce((s, i) => s + i.amountCents, 0), 1200000);
  assert.equal(c.candidates.length, 0, 'la compra ya tiene plan');
  let cal = await plan.loadCalendar();
  assert.equal(cal.upcoming.groups.flatMap((g) => g.events).filter((e) => e.type === 'installment').length, 0, 'total_now: no hay mensualidades en el presupuesto');
  await plan.setPlanMode(p.id, 'monthly');
  cal = await plan.loadCalendar({ year: 2026, month: 12 });
  const inst = cal.days.flatMap((d) => d.events).filter((e) => e.type === 'installment');
  assert.deepEqual(inst.map((e) => e.dayKey), ['2026-12-10']);
  assert.equal(cal.totals.installmentsCents, 100000);
  assert.equal(cal.totals.outCents, 0, 'las mensualidades no suman a las salidas (van en el pago de la tarjeta)');
  c = await plan.loadCardDetail(card.id);
  assert.equal(c.cycle.statementCents, 100000);
  await plan.deletePlan(p.id);
  assert.equal((await plan.loadCardDetail(card.id)).plans.length, 0);
});

test('MSI: validaciones al crear un plan', async () => {
  const { plan, db, repo } = await setup();
  const card = await creditCard(db);
  const debit = await repo.accounts.createAccount(db, { name: 'Débito', kind: 'debit', opening_date: 0 });
  const buy = await expense(db, { account_id: card.id, amount_cents: 60000, occurred_at: at(2026, 11, 5) });
  const dm = await expense(db, { account_id: debit.id, amount_cents: 60000, occurred_at: at(2026, 11, 5) });
  await assert.rejects(plan.createPlanFromMovement(buy.id, { months: 1 }), RangeError);
  await assert.rejects(plan.createPlanFromMovement(buy.id, { months: 6, mode: 'x' }), RangeError);
  await assert.rejects(plan.createPlanFromMovement(dm.id, { months: 6 }), /tarjeta de crédito/);
  await plan.createPlanFromMovement(buy.id, { months: 6 });
  await assert.rejects(plan.createPlanFromMovement(buy.id, { months: 6 }), /ya tiene/);
  assert.equal(await plan.loadCardDetail(debit.id), null);
});
