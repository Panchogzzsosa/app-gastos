import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, creditCard, at, NOW } from './helpers.js';

const days = (cal, type) => cal.days.filter((d) => d.events.some((e) => e.type === type)).map((d) => d.day);

test('calendario: recurrente del 31 cae en el último día de cada mes (28/29/30/31)', async () => {
  const { plan } = await setup();
  await plan.saveRecurring({ name: 'Renta', kind: 'bill', amountCents: 800000, frequency: 'monthly', firstDate: '2026-12-31' });
  const dayOf = async (y, m) => days(await plan.loadCalendar({ year: y, month: m }), 'bill');
  assert.deepEqual(await dayOf(2026, 12), [31]);
  assert.deepEqual(await dayOf(2027, 1), [31]);
  assert.deepEqual(await dayOf(2027, 2), [28]);
  assert.deepEqual(await dayOf(2027, 4), [30]);
  assert.deepEqual(await dayOf(2028, 2), [29]);
});

test('calendario: cortes y fechas límite de tarjeta con corte 31 / 30', async () => {
  const { plan, db } = await setup();
  await creditCard(db, { statement_day: 31, payment_due_day: 20 });
  const feb = await plan.loadCalendar({ year: 2027, month: 2 });
  assert.deepEqual(days(feb, 'card_cut'), [28]);
  assert.deepEqual(days(feb, 'card_due'), [20]);
  assert.deepEqual(days(await plan.loadCalendar({ year: 2027, month: 4 }), 'card_cut'), [30]);
  assert.deepEqual(days(await plan.loadCalendar({ year: 2028, month: 2 }), 'card_cut'), [29]);
});

test('calendario: mes, offset lunes-domingo, ingresos, metas y lista de 30 días cronológica', async () => {
  const { plan, db, repo } = await setup();
  await plan.saveRecurring({ name: 'Netflix', amountCents: 19900, frequency: 'monthly', firstDate: '2026-12-05' });
  await plan.saveRecurring({ name: 'Sueldo', kind: 'income', amountCents: 2500000, frequency: 'biweekly', firstDate: '2026-11-30' });
  await repo.goals.createGoal(db, { name: 'Viaje', target_cents: 500000, target_date: at(2026, 12, 20) });
  const cal = await plan.loadCalendar();
  assert.equal(cal.daysInMonth, 30);
  assert.equal(cal.firstOffset, 6, '1 nov 2026 es domingo');
  assert.equal(cal.days.find((d) => d.isToday).day, 27);
  const dec = await plan.loadCalendar({ year: 2026, month: 12 });
  assert.equal(dec.firstOffset, 1);
  assert.deepEqual(days(dec, 'subscription'), [5]);
  assert.deepEqual(days(dec, 'goal'), [20]);
  assert.deepEqual(days(dec, 'income'), [14, 28]);
  assert.equal(dec.totals.inCents, 5000000);
  const ats = cal.upcoming.groups.map((g) => g.dueAt);
  assert.deepEqual(ats, [...ats].sort((a, b) => a - b));
  assert.ok(cal.upcoming.groups.flatMap((g) => g.events).some((e) => e.label === 'Netflix'));
  assert.equal(cal.upcoming.days, 30);
});

test('calendario: sin datos devuelve estructura vacía', async () => {
  const { plan } = await setup();
  const cal = await plan.loadCalendar();
  assert.equal(cal.totals.count, 0);
  assert.deepEqual(cal.upcoming.groups, []);
  assert.ok(NOW);
});
