import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, seedRealNotices, addBbva, NOW, at } from './helpers.js';
import * as repo from '../../app/js/db/repo/index.js';

test('loadHome con los 3 avisos reales procesados', async () => {
  const t = await setup();
  await addBbva(t);
  await seedRealNotices(t);
  const r = await t.svc.processNow({ now: NOW });
  assert.equal(r.parsed, 3);
  const home = await t.svc.loadHome();
  assert.equal(home.month, 11);
  assert.equal(home.budgetCents, 2000000);
  // compra TDD 184.71 (confirmada) + cargo de cuenta 1,500.00 (pendiente, cuenta); el abono sin clasificar no es ingreso
  assert.equal(home.spentCents, 18471 + 150000);
  assert.equal(home.incomeInCents, 0);
  assert.equal(home.extras.porClasificar.count, 1);
  assert.equal(home.extras.porClasificar.totalCents, 50000);
  assert.equal(home.committedCents, 0);
  assert.deepEqual(home.upcoming, []);
  assert.equal(home.uncategorized.count, 2);
  assert.ok(home.toReview >= 2);
  assert.equal(home.dayOfMonth, 27);
  assert.equal(home.daysTotal, 30);
  // saldo disponible = apertura 5,000 + abono pendiente (cuenta) − gastos; Efectivo = 0
  assert.equal(typeof home.extras.disponibleCents, 'number');
  assert.equal(home.todayRows.length, 0);
});

test('el texto de los avisos no se interpreta como HTML (comercio con <img onerror>)', async () => {
  const t = await setup();
  await addBbva(t);
  t.insertRaw({ package: 'com.bancomer.mbanking', post_time: NOW - 3600000, title: 'Compra con TDD', text: 'Compra con TDD en <img src=x onerror=alert(1)> $50.00 27 noviembre 10:43h' });
  await t.svc.processNow({ now: NOW });
  const home = await t.svc.loadHome();
  const row = home.todayRows[0];
  assert.ok(row.merchant.includes('<IMG'));
});

test('filtros de movimientos: texto, cuenta, categoría, monto, estado y mes', async () => {
  const t = await setup();
  const { accounts: [bbva] } = await addBbva(t);
  const [cash] = (await t.svc.loadAccounts()).accounts.filter((a) => a.kind === 'cash');
  const cats = await repo.categories.listCategories(t.db, { kind: 'expense' });
  const comida = cats.find((c) => c.name === 'Comida');
  const mk = (o) => t.svc.createManual({ type: 'expense', occurredAt: at(2026, 11, 10), ...o }, { now: NOW });
  await mk({ amountCents: 8600, accountId: bbva.id, categoryId: comida.id, text: 'Oxxo' });
  await mk({ amountCents: 25000, accountId: cash.id, text: 'Tianguis' });
  await mk({ amountCents: 120000, accountId: bbva.id, categoryId: comida.id, text: 'Cena', occurredAt: at(2026, 10, 15) });
  const all = await t.svc.loadMovements({ year: 2026, month: 11 });
  assert.equal(all.total, 2);
  assert.equal(all.totals.spendCents, 33600);
  assert.equal((await t.svc.loadMovements({ year: 2026, month: 11, text: 'oxxo' })).total, 1);
  assert.equal((await t.svc.loadMovements({ year: 2026, month: 11, accountId: cash.id })).total, 1);
  assert.equal((await t.svc.loadMovements({ year: 2026, month: 11, categoryId: comida.id })).total, 1);
  assert.equal((await t.svc.loadMovements({ year: 2026, month: 11, minCents: 10000 })).total, 1);
  assert.equal((await t.svc.loadMovements({ year: 2026, month: 11, maxCents: 10000 })).total, 1);
  assert.equal((await t.svc.loadMovements({ year: 2026, month: 11, state: 'sin_categoria' })).total, 1);
  assert.equal((await t.svc.loadMovements({ year: 2026, month: 10 })).total, 1);
  const g = all.groups[0];
  assert.equal(g.label, 'Mar 10 nov');
  assert.equal(g.subtotalCents, -33600);
  // eliminar = reversible y fuera de la lista por omisión
  const [m] = (await t.svc.loadMovements({ year: 2026, month: 11, text: 'oxxo' })).groups[0].rows;
  const undo = await t.svc.softDelete(m.id, { now: NOW });
  assert.equal((await t.svc.loadMovements({ year: 2026, month: 11 })).total, 1);
  assert.equal((await t.svc.loadMovements({ year: 2026, month: 11, state: 'eliminados' })).total, 1);
  await t.svc.restore(undo, { now: NOW });
  assert.equal((await t.svc.loadMovements({ year: 2026, month: 11 })).total, 2);
});

test('detalle: aviso original, historial legible, edición y etiquetas', async () => {
  const t = await setup();
  await addBbva(t);
  await seedRealNotices(t);
  await t.svc.processNow({ now: NOW });
  const list = await t.svc.loadMovements({ year: 2026, month: 11 });
  const tdd = list.groups.flatMap((g) => g.rows).find((r) => r.merchant === 'SHEIN');
  const d = await t.svc.getMovementDetail(tdd.id);
  assert.equal(d.sources.length, 1);
  assert.match(d.sources[0].text, /EBANX 1\*SHEIN1/);
  assert.ok(d.history.some((h) => /Se creó desde el aviso/.test(h.what)));
  const cats = d.expenseCategories;
  await t.svc.editMovement(tdd.id, { categoryId: cats[0].id, notes: 'regalo' });
  await t.svc.setTags(tdd.id, ['mx', 'regalo']);
  const d2 = await t.svc.getMovementDetail(tdd.id);
  assert.equal(d2.movement.notes, 'regalo');
  assert.deepEqual(d2.movement.tags.map((x) => x.name), ['mx', 'regalo']);
  assert.ok(d2.history[0].text.includes('Tú'));
  await t.svc.setTags(tdd.id, ['mx']);
  assert.deepEqual((await t.svc.getMovementDetail(tdd.id)).movement.tags.map((x) => x.name), ['mx']);
});

test('dividir en partes respeta el total y se puede deshacer', async () => {
  const t = await setup();
  const { accounts: [a] } = await addBbva(t);
  const m = await t.svc.createManual({ type: 'expense', amountCents: 10000, accountId: a.id, text: 'Súper', occurredAt: NOW - 1000 }, { now: NOW });
  const [c1, c2] = await repo.categories.listCategories(t.db, { kind: 'expense' });
  const s = await t.svc.splitMovement(m.id, [{ category_id: c1.id, amount_cents: 6000 }, { category_id: c2.id, amount_cents: 4000 }]);
  assert.equal(s.has_splits, 1);
  await assert.rejects(t.svc.splitMovement(m.id, [{ category_id: c1.id, amount_cents: 1 }, { category_id: c2.id, amount_cents: 1 }]));
  assert.equal((await t.svc.unsplitMovement(m.id)).has_splits, 0);
});

test('captura rápida: gasto, ingreso, reembolso y transferencia; valida importe y cuenta', async () => {
  const t = await setup();
  const { accounts: [a] } = await addBbva(t);
  const [cash] = (await t.svc.loadAccounts()).accounts.filter((x) => x.kind === 'cash');
  const opts = await t.svc.captureOptions();
  assert.equal(opts.defaultAccountId, a.id);
  await assert.rejects(t.svc.createManual({ type: 'expense', amountCents: 0, accountId: a.id }), /mayor a cero/);
  await assert.rejects(t.svc.createManual({ type: 'expense', amountCents: 100 }), /cuenta/i);
  const inc = await t.svc.createManual({ type: 'income', amountCents: 300000, accountId: a.id, incomeType: 'salary', text: 'Nómina' }, { now: NOW });
  assert.equal(inc.kind, 'income'); assert.equal(inc.income_type, 'salary'); assert.equal(inc.status, 'confirmed');
  const ref = await t.svc.createManual({ type: 'income', amountCents: 5000, accountId: a.id, incomeType: 'refund' }, { now: NOW });
  assert.equal(ref.kind, 'refund');
  const tr = await t.svc.createManual({ type: 'transfer', amountCents: 20000, accountId: a.id, toAccountId: cash.id }, { now: NOW });
  assert.equal(tr.out.transfer_group_id, tr.in.transfer_group_id);
  const home = await t.svc.loadHome();
  assert.equal(home.incomeInCents, 300000);
  assert.equal(home.spentCents, 0); // transferencia y reembolso no son gasto
});

test('conciliación de saldo crea un ajuste que no es gasto', async () => {
  const t = await setup();
  const { accounts: [a] } = await addBbva(t);
  const r = await t.svc.reconcile(a.id, 480000, { now: NOW });
  assert.equal(r.adjusted, true);
  assert.equal(r.diffCents, -20000);
  assert.equal(r.movement.kind, 'adjustment');
  assert.equal(r.account.balance_cents, 480000);
  assert.equal((await t.svc.loadHome()).spentCents, 0);
  assert.equal((await t.svc.reconcile(a.id, 480000, { now: NOW })).adjusted, false);
  await assert.rejects(t.svc.reconcile(a.id, NaN));
});
