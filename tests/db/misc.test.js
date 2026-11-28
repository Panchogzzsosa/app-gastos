import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import * as cats from '../../app/js/db/repo/categories.js';
import * as settings from '../../app/js/db/repo/settings.js';
import * as rules from '../../app/js/db/repo/rules.js';
import * as reviews from '../../app/js/db/repo/reviewItems.js';
import * as mv from '../../app/js/db/repo/movements.js';
import { monthRange, monthOf, localToEpoch } from '../../app/js/db/repo/dates.js';

test('settings: por defecto, set/get tipados y validación', async () => {
  const { db } = await makeTestDb();
  assert.equal(await settings.getSetting(db, 'monthly_cap_cents'), 2000000);
  assert.equal(await settings.getSetting(db, 'lock_enabled'), false);
  assert.equal(await settings.getSetting(db, 'inexistente', 'x'), 'x');
  await settings.setSetting(db, 'monthly_cap_cents', 1850000);
  await settings.setSetting(db, 'lock_enabled', true);
  await settings.setSetting(db, 'theme', 'oscuro');
  assert.equal(await settings.getSetting(db, 'monthly_cap_cents'), 1850000);
  assert.equal(await settings.getSetting(db, 'lock_enabled'), true);
  assert.equal(await settings.getSetting(db, 'theme'), 'oscuro');
  await assert.rejects(settings.setSetting(db, 'monthly_cap_cents', 100.5), RangeError);
  await assert.rejects(settings.setSetting(db, 'lock_enabled', 'si'), TypeError);
  const all = await settings.getAllSettings(db);
  assert.equal(all.savings_goal_cents, 1000000);
  assert.equal(all.theme, 'oscuro');
});

test('categorías: crear, archivar, filtrar por tipo', async () => {
  const { db } = await makeTestDb();
  const c = await cats.createCategory(db, { name: 'Mascotas', kind: 'expense' });
  assert.equal(c.system, 0);
  await cats.archiveCategory(db, c.id);
  assert.equal((await cats.listCategories(db, { kind: 'expense' })).some((x) => x.id === c.id), false);
  assert.equal((await cats.listCategories(db, { kind: 'expense', includeArchived: true })).some((x) => x.id === c.id), true);
  assert.equal((await cats.listCategories(db, { kind: 'income' })).length, 3);
});

test('reglas: CRUD con JSON, orden por prioridad y hits', async () => {
  const { db } = await makeTestDb();
  const a = await rules.createRule(db, { match: { merchant: 'OXXO' }, action: { category: 'Comida' }, priority: 50 });
  const b = await rules.createRule(db, { match: { merchant: 'UBER' }, action: { category: 'Transporte' }, priority: 10, source: 'seed' });
  assert.deepEqual((await rules.listRules(db)).map((r) => r.id), [b.id, a.id]);
  assert.deepEqual(a.match, { merchant: 'OXXO' });
  await rules.updateRule(db, a.id, { enabled: false, action: { category: 'Súper' } });
  assert.deepEqual((await rules.listRules(db, { enabledOnly: true })).map((r) => r.id), [b.id]);
  assert.deepEqual((await rules.getRule(db, a.id)).action, { category: 'Súper' });
  await rules.recordRuleHit(db, b.id, 77);
  const hit = await rules.getRule(db, b.id);
  assert.deepEqual([hit.hits, hit.last_hit_at], [1, 77]);
  await rules.deleteRule(db, a.id);
  assert.equal(await rules.getRule(db, a.id), null);
  await assert.rejects(rules.createRule(db, { match: {}, action: {}, source: 'otro' }), RangeError);
});

test('review items: abrir, listar, resolver, contar', async () => {
  const { db } = await makeTestDb();
  const m = await mv.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: 100, occurred_at: 1, status: 'review' });
  const r = await reviews.openReviewItem(db, { movement_id: m.id, reasons: ['sin_cuenta', 'comercio_nuevo'] });
  assert.deepEqual(r.reasons, ['sin_cuenta', 'comercio_nuevo']);
  assert.equal(await reviews.countOpenReviewItems(db), 1);
  assert.equal((await reviews.listReviewItems(db)).length, 1);
  const done = await reviews.resolveReviewItem(db, r.id, 'confirmed', 99);
  assert.deepEqual([done.resolved_at, done.resolution], [99, 'confirmed']);
  assert.equal(await reviews.countOpenReviewItems(db), 0);
  assert.equal((await reviews.listReviewItems(db, { resolved: true })).length, 1);
  assert.equal((await reviews.reviewItemsForMovement(db, m.id)).length, 1);
});

test('monthRange: mes local de México, bordes y fin de año', () => {
  const nov = monthRange(2026, 11);
  assert.equal(nov.start, Date.UTC(2026, 10, 1, 6)); // UTC-6 sin horario de verano desde 2022
  assert.equal(nov.end, Date.UTC(2026, 11, 1, 6));
  assert.equal(monthRange(2026, 12).end, Date.UTC(2027, 0, 1, 6));
  // 23:59 del 30-nov local pertenece a noviembre; 00:01 del 1-dic a diciembre
  const late = localToEpoch(2026, 11, 30, 23, 59);
  const early = localToEpoch(2026, 12, 1, 0, 1);
  assert.ok(late >= nov.start && late < nov.end);
  assert.ok(early >= nov.end);
  assert.deepEqual(monthOf(late), { year: 2026, month: 11 });
  assert.deepEqual(monthOf(early), { year: 2026, month: 12 });
  // horario de verano histórico: julio 2020 era UTC-5
  assert.equal(monthRange(2020, 7).start, Date.UTC(2020, 6, 1, 5));
  assert.throws(() => monthRange(2026, 13), RangeError);
});

test('un cargo 23:59 con aviso 00:01 cae en el mes correcto (resumen)', async () => {
  const { db } = await makeTestDb();
  await mv.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: 500, occurred_at: localToEpoch(2026, 11, 30, 23, 59), captured_at: localToEpoch(2026, 12, 1, 0, 1) });
  const nov = monthRange(2026, 11);
  const dec = monthRange(2026, 12);
  assert.equal((await mv.periodSummary(db, { from: nov.start, to: nov.end })).spend_cents, 500);
  assert.equal((await mv.periodSummary(db, { from: dec.start, to: dec.end })).spend_cents, 0);
});
