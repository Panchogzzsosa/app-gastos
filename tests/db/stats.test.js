import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import * as repo from '../../app/js/db/repo/index.js';
import { monthRange } from '../../app/js/db/repo/dates.js';
import { localMidnight } from '../../app/js/ledger/time.js';

const D = (y, m, d, h = 12) => localMidnight(y, m, d) + h * 3600000;
const { start: FROM, end: TO } = monthRange(2026, 3);

const exp = (db, cents, at, extra = {}) =>
  repo.movements.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: cents, occurred_at: at, ...extra });

async function world() {
  const t = await makeTestDb();
  const { db } = t;
  const cat = (name) => repo.categories.categoryByName(db, name).then((c) => c.id);
  t.food = await cat('Comida');
  t.ocio = await cat('Ocio');
  t.hogar = await cat('Hogar/Renta');
  t.acc = (await repo.accounts.listAccounts(db))[0].id;
  t.sav = (await repo.accounts.createAccount(db, { name: 'Ahorro', kind: 'savings', opening_date: 0 })).id;
  return t;
}

test('monthTotals: invariante Σ categorías + sin categoría = gasto; splits sin doble conteo; refund resta', async () => {
  const t = await world();
  const { db } = t;
  await exp(db, 10000, D(2026, 3, 2), { category_id: t.food, account_id: t.acc });
  await exp(db, 5000, D(2026, 3, 3), { account_id: t.acc }); // sin categoría
  const split = await exp(db, 30000, D(2026, 3, 4), { category_id: t.food, account_id: t.acc });
  await repo.movements.splitMovement(db, split.id, [{ category_id: t.food, amount_cents: 20000 }, { category_id: t.ocio, amount_cents: 7000 }, { category_id: null, amount_cents: 3000 }]);
  await repo.movements.insertMovement(db, { kind: 'refund', direction: 'in', amount_cents: 2500, category_id: t.food, occurred_at: D(2026, 3, 5), account_id: t.acc });
  await exp(db, 99999, D(2026, 3, 6), { category_id: t.ocio, status: 'reversed' });
  await exp(db, 88888, D(2026, 3, 6), { category_id: t.ocio, status: 'review' });
  await exp(db, 77777, D(2026, 4, 1), { category_id: t.ocio }); // fuera del mes
  await exp(db, 4000, D(2026, 3, 7), { category_id: t.ocio, is_saving: 1 }); // no es gasto
  await repo.movements.createTransfer(db, { from_account_id: t.acc, to_account_id: t.sav, amount_cents: 50000, occurred_at: D(2026, 3, 8), is_saving: true });
  await repo.movements.createTransfer(db, { from_account_id: t.acc, to_account_id: t.sav, amount_cents: 11111, occurred_at: D(2026, 3, 9) }); // transfer normal
  await repo.movements.insertMovement(db, { kind: 'income', direction: 'in', amount_cents: 1500000, income_type: 'salary', occurred_at: D(2026, 3, 1) });
  await repo.movements.insertMovement(db, { kind: 'income', direction: 'in', amount_cents: 20000, income_type: 'other', occurred_at: D(2026, 3, 10) });
  await repo.movements.insertMovement(db, { kind: 'income', direction: 'in', amount_cents: 70000, income_type: 'loan', occurred_at: D(2026, 3, 10) });
  await repo.movements.insertMovement(db, { kind: 'income', direction: 'in', amount_cents: 33000, occurred_at: D(2026, 3, 11) }); // unclassified/review

  const r = await repo.stats.monthTotals(db, { from: FROM, to: TO });
  const byCat = Object.fromEntries(r.by_category.map((c) => [c.category_id, c.spend_cents]));
  // comida: 10000 + 20000 (parte) − 2500 refund; ocio: 7000; sin categoría: 5000 + 3000
  assert.equal(byCat[t.food], 27500);
  assert.equal(byCat[t.ocio], 7000);
  assert.equal(r.uncategorized_cents, 8000);
  assert.equal(r.spend_cents, 10000 + 5000 + 30000 - 2500);
  assert.equal(r.by_category.reduce((s, c) => s + c.spend_cents, 0) + r.uncategorized_cents, r.spend_cents);
  assert.equal(r.income_cents, 1520000);
  assert.equal(r.unclassified_income_cents, 33000);
  assert.equal(r.saved_cents, 50000, 'una pata por grupo; transfer normal no ahorra');
  assert.equal(r.by_category[0].name, 'Comida');
  // Coincide con periodSummary (semántica contable única)
  const ps = await repo.movements.periodSummary(db, { from: FROM, to: TO });
  assert.equal(r.spend_cents, ps.spend_cents);
  assert.equal(r.income_cents, ps.income_cents);
});

test('monthTotals: rango vacío y parámetros inválidos', async () => {
  const { db } = await makeTestDb();
  const r = await repo.stats.monthTotals(db, { from: FROM, to: TO });
  assert.deepEqual({ ...r, from: 0, to: 0 }, { from: 0, to: 0, spend_cents: 0, uncategorized_cents: 0, by_category: [], income_cents: 0, unclassified_income_cents: 0, saved_cents: 0 });
  await assert.rejects(repo.stats.monthTotals(db, { from: 'x', to: 1 }), RangeError);
  await assert.rejects(repo.stats.monthTotals(db, { from: 10, to: 1 }), RangeError);
});

test('topMerchants: orden, tope y refund restando', async () => {
  const t = await world();
  const { db } = t;
  for (let i = 0; i < 60; i++) await exp(db, 100 + i, D(2026, 3, 2), { merchant_norm: `comercio ${i}` });
  await exp(db, 50000, D(2026, 3, 3), { merchant_norm: 'oxxo' });
  await exp(db, 30000, D(2026, 3, 4), { merchant_norm: 'oxxo' });
  await repo.movements.insertMovement(db, { kind: 'refund', direction: 'in', amount_cents: 10000, merchant_norm: 'oxxo', occurred_at: D(2026, 3, 5) });
  await exp(db, 999999, D(2026, 3, 3), { merchant_norm: 'ahorro', is_saving: 1 });
  const top = await repo.stats.topMerchants(db, { from: FROM, to: TO, limit: 3 });
  assert.deepEqual(top.map((x) => x.merchant), ['oxxo', 'comercio 59', 'comercio 58']);
  assert.equal(top[0].spend_cents, 70000);
  assert.equal(top[0].count, 3);
  assert.equal((await repo.stats.topMerchants(db, { from: FROM, to: TO, limit: 9999 })).length, 50);
  assert.equal((await repo.stats.topMerchants(db, { from: FROM, to: TO })).length, 10);
});

test('spendByDay: días locales, relleno y cruce de medianoche UTC', async () => {
  const t = await world();
  const { db } = t;
  // 23:30 locales del 1-mar = 05:30 UTC del 2-mar: debe contar el día 1 local.
  await exp(db, 1000, D(2026, 3, 1, 23) + 30 * 60000);
  await exp(db, 500, D(2026, 3, 1, 0));
  await exp(db, 700, D(2026, 3, 31, 23));
  await repo.movements.insertMovement(db, { kind: 'refund', direction: 'in', amount_cents: 200, occurred_at: D(2026, 3, 3) });
  const filled = await repo.stats.spendByDay(db, { from: FROM, to: TO });
  assert.equal(filled.length, 31);
  assert.equal(filled[0].date, '2026-03-01');
  assert.equal(filled[0].spend_cents, 1500);
  assert.equal(filled[1].spend_cents, 0);
  assert.equal(filled[2].spend_cents, -200);
  assert.equal(filled[30].date, '2026-03-31');
  assert.equal(filled[30].spend_cents, 700);
  assert.equal(filled.reduce((s, d) => s + d.spend_cents, 0), (await repo.stats.monthTotals(db, { from: FROM, to: TO })).spend_cents);
  const sparse = await repo.stats.spendByDay(db, { from: FROM, to: TO, fill: false });
  assert.deepEqual(sparse.map((d) => d.date), ['2026-03-01', '2026-03-03', '2026-03-31']);
  assert.equal(filled.truncated, false);
});

test('spendByDay: pagina más de 2000 filas sin perder ninguna', async () => {
  const { db } = await makeTestDb();
  const stmts = [];
  for (let i = 0; i < 4500; i++) {
    stmts.push({
      sql: `INSERT INTO movements (kind, status, direction, amount_cents, occurred_at, captured_at, source, created_at, updated_at)
            VALUES ('expense','confirmed','out', 10, ?, 0, 'manual', 0, 0)`,
      params: [D(2026, 3, 1 + (i % 28)) + i],
    });
  }
  await db.transaction(stmts);
  const days = await repo.stats.spendByDay(db, { from: FROM, to: TO, fill: false });
  assert.equal(days.reduce((s, d) => s + d.spend_cents, 0), 45000);
  assert.equal(days.truncated, false);
});

test('monthlyTrend: meses calendario locales, ascendente, tope 60', async () => {
  const t = await world();
  const { db } = t;
  const now = D(2026, 3, 15);
  await exp(db, 1000, D(2026, 3, 1, 0)); // primer instante local de marzo
  await exp(db, 2000, D(2026, 2, 28, 23) + 59 * 60000); // último minuto de feb local (ya es 1-mar en UTC)
  await exp(db, 3000, D(2025, 12, 31, 20)); // 1-ene UTC pero diciembre local
  await exp(db, 4000, D(2025, 12, 5));
  await repo.movements.insertMovement(db, { kind: 'income', direction: 'in', amount_cents: 9000, income_type: 'salary', occurred_at: D(2026, 1, 15) });
  const tr = await repo.stats.monthlyTrend(db, 4, now);
  assert.deepEqual(tr.map((x) => `${x.year}-${x.month}`), ['2025-12', '2026-1', '2026-2', '2026-3']);
  assert.deepEqual(tr.map((x) => x.spend_cents), [7000, 0, 2000, 1000]);
  assert.deepEqual(tr.map((x) => x.income_cents), [0, 9000, 0, 0]);
  assert.equal((await repo.stats.monthlyTrend(db, 500, now)).length, 60);
  assert.equal((await repo.stats.monthlyTrend(db, 1, now)).length, 1);
  await assert.rejects(repo.stats.monthlyTrend(db, 0, now), RangeError);
});

test('listMovementsByDay: agrupa por día local, pagina y tope de 500', async () => {
  const t = await world();
  const { db } = t;
  await exp(db, 100, D(2026, 3, 1, 23) + 30 * 60000, { account_id: t.acc });
  await exp(db, 200, D(2026, 3, 1, 8), { account_id: t.acc });
  await exp(db, 300, D(2026, 3, 2, 9), { account_id: t.acc });
  const split = await exp(db, 400, D(2026, 3, 2, 10), { account_id: t.acc });
  await repo.movements.splitMovement(db, split.id, [{ category_id: t.food, amount_cents: 150 }, { category_id: t.ocio, amount_cents: 250 }]);
  await repo.movements.insertMovement(db, { kind: 'income', direction: 'in', amount_cents: 1000, income_type: 'salary', occurred_at: D(2026, 3, 2, 7), account_id: t.acc });
  const all = await repo.browse.listMovementsByDay(db, { from: FROM, to: TO });
  assert.deepEqual(all.days.map((d) => d.date), ['2026-03-02', '2026-03-01']);
  assert.equal(all.days[0].movements.length, 3);
  assert.equal(all.days[0].out_cents, 700);
  assert.equal(all.days[0].in_cents, 1000);
  assert.equal(all.days[1].movements.length, 2);
  assert.equal(all.hasMore, false);
  assert.equal(all.days[0].movements.find((m) => m.id === split.id).splits.length, 2);

  const p1 = await repo.browse.listMovementsByDay(db, { from: FROM, to: TO, limit: 2 });
  assert.equal(p1.days.flatMap((d) => d.movements).length, 2);
  assert.equal(p1.hasMore, true);
  const p2 = await repo.browse.listMovementsByDay(db, { from: FROM, to: TO, limit: 2, offset: p1.nextOffset });
  assert.equal(p2.days.flatMap((d) => d.movements).length, 2);
  const p3 = await repo.browse.listMovementsByDay(db, { from: FROM, to: TO, limit: 2, offset: p2.nextOffset });
  assert.equal(p3.hasMore, false);
  assert.equal(p3.days.flatMap((d) => d.movements).length, 1);
  assert.equal((await repo.browse.listMovementsByDay(db, { categoryId: t.food, from: FROM, to: TO })).days[0].movements[0].id, split.id);

  const stmts = [];
  for (let i = 0; i < 700; i++) {
    stmts.push({
      sql: `INSERT INTO movements (kind, status, direction, amount_cents, occurred_at, captured_at, source, created_at, updated_at)
            VALUES ('expense','confirmed','out', 1, ?, 0, 'manual', 0, 0)`,
      params: [D(2026, 3, 20) + i],
    });
  }
  await db.transaction(stmts);
  const big = await repo.browse.listMovementsByDay(db, { limit: 100000 });
  assert.equal(big.days.flatMap((d) => d.movements).length, 500);
  assert.equal(big.hasMore, true);
});

test('searchMovements: texto, varias palabras, categoría, monto y escapes LIKE', async () => {
  const t = await world();
  const { db } = t;
  await exp(db, 25000, D(2026, 3, 2), { merchant_raw: 'OXXO SUC 12', merchant_norm: 'oxxo', category_id: t.food });
  await exp(db, 25000, D(2026, 3, 3), { merchant_raw: 'Cine Hoyts', merchant_norm: 'cinepolis', category_id: t.ocio, notes: 'viernes con amigos' });
  await exp(db, 12345, D(2026, 3, 4), { merchant_norm: '100% natural', description: 'jugo' });
  await exp(db, 100, D(2026, 3, 5), { merchant_norm: 'otro_x' });
  const s = (text, o = {}) => repo.browse.searchMovements(db, { text, ...o }).then((r) => r.items.map((m) => m.merchant_norm));
  assert.deepEqual(await s('oxxo'), ['oxxo']);
  assert.deepEqual(await s('OXXO'), ['oxxo']);
  assert.deepEqual(await s('amigos viernes'), ['cinepolis']);
  assert.deepEqual(await s('ocio'), ['cinepolis'], 'nombre de categoría');
  assert.deepEqual(await s('250'), ['cinepolis', 'oxxo'], 'monto exacto 250.00');
  assert.deepEqual(await s('123.45'), ['100% natural']);
  assert.deepEqual(await s('100%'), ['100% natural'], '% literal');
  assert.deepEqual(await s('_x'), ['otro_x'], '_ literal');
  assert.deepEqual(await s('%'), ['100% natural']);
  assert.deepEqual(await s('   '), []);
  assert.deepEqual(await s(undefined), []);
  assert.deepEqual(await s("'; DROP TABLE movements; --"), []);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM movements'))[0].n, 4);
  assert.deepEqual(await s('250', { from: D(2026, 3, 3), to: TO }), ['cinepolis']);
  const page = await repo.browse.searchMovements(db, { text: '250', limit: 1 });
  assert.equal(page.items.length, 1);
  assert.equal(page.hasMore, true);
  assert.equal((await repo.browse.searchMovements(db, { text: 'oxxo', limit: 99999 })).items.length, 1);
});
