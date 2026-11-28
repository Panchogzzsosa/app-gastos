import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, expense, at, CAT } from './helpers.js';

test('presupuestos: avance respeta divisiones, reembolsos y excluye lo que no es gasto', async () => {
  const t = await setup();
  const { db, plan, repo } = t;
  await plan.saveBudget({ categoryId: CAT.comida, capCents: 100000 });
  await expense(db, { amount_cents: 20000, category_id: CAT.comida, occurred_at: at(2026, 11, 3) });
  // 40000 dividido: 25000 comida + 15000 súper (el padre no cuenta doble)
  const split = await expense(db, { amount_cents: 40000, category_id: CAT.comida, occurred_at: at(2026, 11, 5) });
  await repo.movements.splitMovement(db, split.id, [{ category_id: CAT.comida, amount_cents: 25000 }, { category_id: CAT.super, amount_cents: 15000 }]);
  await repo.movements.insertMovement(db, { kind: 'refund', direction: 'in', amount_cents: 5000, category_id: CAT.comida, occurred_at: at(2026, 11, 6), status: 'confirmed' });
  await expense(db, { amount_cents: 99900, category_id: CAT.comida, occurred_at: at(2026, 11, 7), status: 'review' }); // no cuenta
  await expense(db, { amount_cents: 99900, category_id: CAT.comida, occurred_at: at(2026, 11, 8), is_saving: 1 });     // no cuenta
  await expense(db, { amount_cents: 99900, category_id: CAT.comida, occurred_at: at(2026, 10, 30) });                  // otro mes

  const d = await plan.loadBudgets();
  assert.equal(d.items.length, 1);
  const it = d.items[0];
  assert.equal(it.spentCents, 20000 + 25000 - 5000);
  assert.equal(it.remainingCents, 100000 - 40000);
  assert.equal(it.level, 'ok');
  assert.deepEqual(d.alerts, []);
  assert.equal(it.prevSpentCents, 99900);
  assert.equal(it.deltaCents, 40000 - 99900);
  // Súper no tiene tope pero tiene gasto: aparece como "sin tope" con sugerencia redondeada
  assert.deepEqual(d.unbudgeted.map((u) => [u.categoryId, u.spentCents, u.suggestedCapCents]), [[CAT.super, 15000, 20000]]);
  assert.equal(d.daysLeft, 4);
});

test('presupuestos: alertas a 80 % y 100 %, ordenadas con lo excedido primero', async () => {
  const t = await setup();
  const { db, plan } = t;
  await plan.saveBudget({ categoryId: CAT.comida, capCents: 100000 });
  await plan.saveBudget({ categoryId: CAT.restaurantes, capCents: 50000 });
  await plan.saveBudget({ categoryId: CAT.super, capCents: 100000 });
  await expense(db, { amount_cents: 80000, category_id: CAT.comida, occurred_at: at(2026, 11, 2) });       // 80 % exacto -> warn
  await expense(db, { amount_cents: 50000, category_id: CAT.restaurantes, occurred_at: at(2026, 11, 2) }); // 100 % -> over
  await expense(db, { amount_cents: 79999, category_id: CAT.super, occurred_at: at(2026, 11, 2) });        // 79.999 % -> ok
  const d = await plan.loadBudgets();
  const level = Object.fromEntries(d.items.map((i) => [i.categoryId, i.level]));
  assert.deepEqual(level, { [CAT.comida]: 'warn', [CAT.restaurantes]: 'over', [CAT.super]: 'ok' });
  assert.deepEqual(d.alerts.map((a) => [a.categoryId, a.level]), [[CAT.restaurantes, 'over'], [CAT.comida, 'warn']]);
  assert.match(d.alerts[0].message, /pasaste/);
  assert.equal(d.items.find((i) => i.categoryId === CAT.restaurantes).overCents, 0);
  await expense(db, { amount_cents: 1000, category_id: CAT.restaurantes, occurred_at: at(2026, 11, 3) });
  const d2 = await plan.loadBudgets();
  assert.equal(d2.items.find((i) => i.categoryId === CAT.restaurantes).overCents, 1000);
});

test('presupuestos: historial de 6 meses y cumplimiento; el mes en curso no cuenta', async () => {
  const t = await setup();
  const { db, plan } = t;
  await plan.saveBudget({ categoryId: CAT.comida, capCents: 100000 });
  const spend = { 6: 90000, 7: 150000, 8: 100000, 9: 100001, 10: 20000 }; // jun..oct
  for (const [m, c] of Object.entries(spend)) await expense(db, { amount_cents: c, category_id: CAT.comida, occurred_at: at(2026, Number(m), 10) });
  await expense(db, { amount_cents: 500000, category_id: CAT.comida, occurred_at: at(2026, 5, 10) }); // fuera de ventana
  const it = (await plan.loadBudgets()).items[0];
  assert.equal(it.history.length, 6);
  assert.deepEqual(it.history.map((h) => [h.month, h.met, h.partial]), [[6, true, false], [7, false, false], [8, true, false], [9, false, false], [10, true, false], [11, true, true]]);
  assert.equal(it.elapsedCount, 5);
  assert.equal(it.metCount, 3);
  // otro mes: ventana termina en ese mes
  const oct = await plan.loadBudgets({ year: 2026, month: 10 });
  assert.equal(oct.items[0].spentCents, 20000);
  assert.equal(oct.items[0].prevSpentCents, 100001);
  assert.equal(oct.isCurrent, false);
});

test('presupuestos: validación, quitar y reactivar', async () => {
  const t = await setup();
  const { plan } = t;
  await assert.rejects(plan.saveBudget({ categoryId: CAT.comida, capCents: 0 }), RangeError);
  await assert.rejects(plan.saveBudget({ categoryId: CAT.comida, capCents: null }), RangeError);
  await assert.rejects(plan.saveBudget({ categoryId: CAT.sueldo, capCents: 1000 }), /categoría de gasto/);
  await assert.rejects(plan.saveBudget({ categoryId: 9999, capCents: 1000 }), RangeError);
  await plan.saveBudget({ categoryId: CAT.comida, capCents: 5000 });
  await plan.saveBudget({ categoryId: CAT.comida, capCents: 7000 });
  let d = await plan.loadBudgets();
  assert.equal(d.items.length, 1);
  assert.equal(d.items[0].capCents, 7000);
  assert.equal(d.options.find((o) => o.value === CAT.comida).hasBudget, true);
  await plan.removeBudget(CAT.comida);
  d = await plan.loadBudgets();
  assert.equal(d.items.length, 0);
  assert.equal(d.options.find((o) => o.value === CAT.comida).hasBudget, false);
});
