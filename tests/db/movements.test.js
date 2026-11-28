import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import * as accounts from '../../app/js/db/repo/accounts.js';
import * as cats from '../../app/js/db/repo/categories.js';
import * as mv from '../../app/js/db/repo/movements.js';

const T0 = Date.UTC(2026, 10, 10, 18);
const base = (extra) => ({ kind: 'expense', direction: 'out', amount_cents: 10000, occurred_at: T0, ...extra });

test('Σ splits = total o error; el estado previo no cambia', async () => {
  const { db } = await makeTestDb();
  const [food, fun] = [await cats.categoryByName(db, 'Comida'), await cats.categoryByName(db, 'Ocio')];
  const m = await mv.insertMovement(db, base({ amount_cents: 10001 }));
  await assert.rejects(mv.splitMovement(db, m.id, [{ category_id: food.id, amount_cents: 5000 }, { category_id: fun.id, amount_cents: 5000 }]), RangeError);
  assert.equal((await mv.getMovement(db, m.id)).has_splits, 0);
  await assert.rejects(mv.splitMovement(db, m.id, [{ category_id: food.id, amount_cents: 10001 }]), RangeError);
  const split = await mv.splitMovement(db, m.id, [{ category_id: food.id, amount_cents: 6001 }, { category_id: fun.id, amount_cents: 4000, note: 'cine' }]);
  assert.equal(split.has_splits, 1);
  assert.equal(split.splits.length, 2);
  assert.equal(split.splits.reduce((a, s) => a + s.amount_cents, 0), 10001);
  // re-dividir reemplaza; cambiar el monto de un movimiento dividido se rechaza
  await mv.splitMovement(db, m.id, [{ category_id: food.id, amount_cents: 1 }, { category_id: fun.id, amount_cents: 10000 }]);
  assert.equal((await mv.getMovement(db, m.id)).splits.length, 2);
  await assert.rejects(mv.updateMovement(db, m.id, { amount_cents: 5 }));
  const cleared = await mv.unsplitMovement(db, m.id);
  assert.deepEqual([cleared.has_splits, cleared.splits.length], [0, 0]);
});

test('el filtro por categoría encuentra movimientos por sus partes', async () => {
  const { db } = await makeTestDb();
  const [food, fun] = [await cats.categoryByName(db, 'Comida'), await cats.categoryByName(db, 'Ocio')];
  const m = await mv.insertMovement(db, base({ category_id: food.id }));
  await mv.splitMovement(db, m.id, [{ category_id: food.id, amount_cents: 6000 }, { category_id: fun.id, amount_cents: 4000 }]);
  assert.equal((await mv.listMovements(db, { categoryId: fun.id })).length, 1);
});

test('UNIQUE(raw_id): reprocesar el mismo aviso es idempotente', async () => {
  const t = await makeTestDb();
  const rawId = t.insertRaw();
  const a = await mv.ensureMovementForRaw(t.db, base({ raw_id: rawId, source: 'notification' }));
  const b = await mv.ensureMovementForRaw(t.db, base({ raw_id: rawId, source: 'notification' }));
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(a.movement.id, b.movement.id);
  assert.equal(await mv.countMovements(t.db), 1);
  await assert.rejects(mv.insertMovement(t.db, base({ raw_id: rawId })), (e) => e.code === 'constraint');
});

test('dos compras idénticas sin raw_id se conservan (dos cafés)', async () => {
  const { db } = await makeTestDb();
  await mv.insertMovement(db, base({ amount_cents: 3000, merchant_raw: 'CAFE' }));
  await mv.insertMovement(db, base({ amount_cents: 3000, merchant_raw: 'CAFE' }));
  assert.equal(await mv.countMovements(db, { merchant: 'cafe' }), 2);
});

test('inyección: comercios maliciosos se guardan y leen tal cual', async () => {
  const { db } = await makeTestDb();
  const evil = ["'; DROP TABLE movements;--", '<img src=x onerror=1>', 'Robert"); DELETE FROM accounts;--', "100% _real_ \\ o'neil"];
  for (const merchant of evil) {
    const m = await mv.insertMovement(db, base({ merchant_raw: merchant, merchant_norm: merchant.toLowerCase(), description: merchant, notes: merchant }));
    const got = await mv.getMovement(db, m.id);
    assert.equal(got.merchant_raw, merchant);
    assert.equal(got.description, merchant);
  }
  assert.equal(await mv.countMovements(db), evil.length);
  // la búsqueda de texto también es literal (% y _ no son comodines)
  assert.equal((await mv.listMovements(db, { text: '100% _real_' })).length, 1);
  assert.equal((await mv.listMovements(db, { text: '%' })).length, 1);
  assert.equal((await mv.listMovements(db, { text: 'DROP TABLE' })).length, 1);
  assert.equal((await db.query("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'movements'"))[0].n, 1);
  // etiqueta y alias con el mismo texto
  await mv.addTag(db, (await mv.listMovements(db))[0].id, evil[0]);
  assert.deepEqual((await mv.listTags(db)).map((t) => t.name), [evil[0]]);
});

test('updateMovement escribe movement_history por campo cambiado', async () => {
  const { db } = await makeTestDb();
  const food = await cats.categoryByName(db, 'Comida');
  const m = await mv.insertMovement(db, base({ merchant_raw: 'OXXO' }));
  const upd = await mv.updateMovement(db, m.id, { category_id: food.id, notes: 'tacos', merchant_raw: 'OXXO' }, { actor: 'rule', now: 5000 });
  assert.equal(upd.category_id, food.id);
  assert.equal(upd.updated_at, 5000);
  const h = await mv.listHistory(db, m.id);
  assert.deepEqual(h.map((r) => [r.field, r.old_value, r.new_value, r.actor]).sort(), [
    ['category_id', null, String(food.id), 'rule'],
    ['notes', null, 'tacos', 'rule'],
  ]);
  const same = await mv.updateMovement(db, m.id, { notes: 'tacos' });
  assert.equal(same.updated_at, 5000);
  assert.equal((await mv.listHistory(db, m.id)).length, 2);
  await assert.rejects(mv.updateMovement(db, m.id, { nope: 1 }), TypeError);
  await assert.rejects(mv.updateMovement(db, m.id, { status: 'borrado' }), (e) => e.code === 'constraint');
});

test('validaciones de monto y transferencias inválidas', async () => {
  const { db } = await makeTestDb();
  await assert.rejects(mv.insertMovement(db, base({ amount_cents: 0 })), RangeError);
  await assert.rejects(mv.insertMovement(db, base({ amount_cents: 10.5 })), RangeError);
  await assert.rejects(mv.insertMovement(db, base({ amount_cents: -5 })), RangeError);
  const [cash] = await accounts.listAccounts(db);
  await assert.rejects(mv.createTransfer(db, { from_account_id: cash.id, to_account_id: cash.id, amount_cents: 100 }), RangeError);
});

test('listado paginado con filtros combinados', async () => {
  const { db } = await makeTestDb();
  const a = await accounts.createAccount(db, { name: 'A', kind: 'debit', opening_date: 0 });
  const b = await accounts.createAccount(db, { name: 'B', kind: 'debit', opening_date: 0 });
  const food = await cats.categoryByName(db, 'Comida');
  for (let i = 0; i < 25; i++) {
    await mv.insertMovement(db, base({
      account_id: i % 2 ? a.id : b.id, amount_cents: 1000 * (i + 1), occurred_at: T0 + i * 1000,
      merchant_raw: i % 5 === 0 ? 'Uber Eats' : 'Walmart', merchant_norm: i % 5 === 0 ? 'uber eats' : 'walmart',
      category_id: i < 10 ? food.id : null, status: i === 24 ? 'pending' : 'confirmed',
    }));
  }
  const p1 = await mv.listMovements(db, { limit: 10 });
  const p2 = await mv.listMovements(db, { limit: 10, offset: 10 });
  assert.equal(p1.length, 10);
  assert.ok(p1[0].occurred_at > p2[0].occurred_at);
  assert.equal(new Set([...p1, ...p2].map((m) => m.id)).size, 20);
  assert.equal(await mv.countMovements(db, { merchant: 'uber' }), 5);
  assert.equal(await mv.countMovements(db, { accountId: a.id }), 12);
  assert.equal(await mv.countMovements(db, { categoryId: food.id }), 10);
  assert.equal(await mv.countMovements(db, { minCents: 20000, maxCents: 22000 }), 3);
  assert.equal(await mv.countMovements(db, { status: 'pending' }), 1);
  assert.equal(await mv.countMovements(db, { from: T0 + 5000, to: T0 + 10000 }), 5);
  assert.equal(await mv.countMovements(db, { merchant: 'uber', accountId: b.id, categoryId: food.id }), 1);
  assert.equal((await mv.listMovements(db, { limit: 100000 })).length, 25);
});

test('etiquetas: agregar, repetir, filtrar y quitar', async () => {
  const { db } = await makeTestDb();
  const m = await mv.insertMovement(db, base());
  await mv.addTag(db, m.id, 'viaje');
  await mv.addTag(db, m.id, 'viaje');
  assert.deepEqual((await mv.getMovement(db, m.id)).tags.map((t) => t.name), ['viaje']);
  assert.equal(await mv.countMovements(db, { tag: 'viaje' }), 1);
  await mv.removeTag(db, m.id, 'viaje');
  assert.equal(await mv.countMovements(db, { tag: 'viaje' }), 0);
});

test('movement_sources y movimientos por aviso fusionado', async () => {
  const t = await makeTestDb();
  const r1 = t.insertRaw();
  const r2 = t.insertRaw();
  const m = await mv.insertMovement(t.db, base({ raw_id: r1 }));
  await mv.addMovementSource(t.db, m.id, r1);
  await mv.addMovementSource(t.db, m.id, r2);
  await mv.addMovementSource(t.db, m.id, r2);
  assert.equal((await t.db.query('SELECT COUNT(*) AS n FROM movement_sources'))[0].n, 2);
});
