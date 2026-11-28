import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, expense, at, CAT } from './helpers.js';

test('el historial de cumplimiento no cuenta meses sin ningún gasto registrado', async () => {
  const { db, plan } = await setup();
  await plan.saveBudget({ categoryId: CAT.comida, capCents: 100000 });
  await expense(db, { amount_cents: 50000, category_id: CAT.comida, occurred_at: at(2026, 10, 10) });  // único mes cerrado con datos
  await expense(db, { amount_cents: 20000, category_id: CAT.comida, occurred_at: at(2026, 11, 3) });   // mes en curso
  const it = (await plan.loadBudgets()).items[0];
  assert.equal(it.elapsedCount, 1, 'solo octubre tiene datos y está cerrado');
  assert.equal(it.metCount, 1);
});

test('un mes cerrado con gasto por encima del tope no cuenta como cumplido', async () => {
  const { db, plan } = await setup();
  await plan.saveBudget({ categoryId: CAT.comida, capCents: 100000 });
  await expense(db, { amount_cents: 150000, category_id: CAT.comida, occurred_at: at(2026, 10, 10) });
  const it = (await plan.loadBudgets()).items[0];
  assert.deepEqual([it.metCount, it.elapsedCount], [0, 1]);
});
