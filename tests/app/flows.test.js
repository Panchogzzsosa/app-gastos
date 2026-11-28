import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, seedRealNotices, addBbva, NOW, at, realNotices } from './helpers.js';
import * as repo from '../../app/js/db/repo/index.js';
import { createDemoServices } from '../../app/js/app/demo.js';
import { captureState, reasonsSummary, ruleSentence } from '../../app/js/app/lib.js';

const q = (t, sql, p = []) => t.db.query(sql, p);

test('onboarding: crea cuentas + alias y asigna los movimientos ya capturados sin cuenta', async () => {
  const t = await setup();
  assert.equal(await t.svc.needsOnboarding(), true);
  await seedRealNotices(t);
  await t.svc.processNow({ now: NOW });
  assert.equal((await q(t, 'SELECT COUNT(*) n FROM movements WHERE account_id IS NULL'))[0].n, 3);

  const res = await t.svc.setupAccounts([
    { name: 'BBVA débito', kind: 'debit', bank: 'bbva', last4: '1428', extraLast4: ['5678'], balanceCents: 500000 },
    { name: 'Efectivo', kind: 'cash', balanceCents: 30000 },
  ], { now: NOW });
  assert.equal(res.accounts.length, 2);
  // Efectivo se reutiliza (la migración ya lo siembra), no se duplica
  assert.equal((await q(t, "SELECT COUNT(*) n FROM accounts WHERE kind='cash'"))[0].n, 1);
  assert.equal((await q(t, "SELECT opening_balance_cents b FROM accounts WHERE kind='cash'"))[0].b, 30000);
  const bbva = res.accounts.find((a) => a.name === 'BBVA débito');
  assert.deepEqual((await repo.accounts.listAliases(t.db, bbva.id)).map((a) => a.last4).sort(), ['1428', '5678']);
  // los 3 movimientos (TDD sin dígitos → única cuenta de débito; cuenta y abono → *1428) quedan asignados
  assert.equal(res.reassigned.assigned, 3);
  assert.equal((await q(t, 'SELECT COUNT(*) n FROM movements WHERE account_id IS NULL'))[0].n, 0);
  assert.equal((await q(t, "SELECT COUNT(*) n FROM review_items WHERE resolved_at IS NULL AND reasons_json LIKE '%account_unmapped%'"))[0].n, 0);
  // historial deja huella
  assert.ok((await q(t, "SELECT COUNT(*) n FROM movement_history WHERE field='account_id'"))[0].n >= 3);

  await t.svc.finishOnboarding({ capCents: 2000000, goalCents: 1000000, incomeCents: 3000000 });
  assert.equal(await t.svc.needsOnboarding(), false);
  const s = await t.svc.loadSettings();
  assert.equal(s.capCents, 2000000);
  // un aviso nuevo con *5678 (alias de tarjeta) cae solo en la cuenta
  t.insertRaw({ package: 'com.bancomer.mbanking', post_time: NOW - 1000, title: 'Aviso de cargo en tu cuenta', text: 'Tienes un cargo a tu cuenta *5678 de $99.00. Abre para más detalles. 27 de noviembre de 2026, 11:59 h' });
  await t.svc.processNow({ now: NOW });
  assert.equal((await q(t, 'SELECT COUNT(*) n FROM movements WHERE account_id IS NULL'))[0].n, 0);
});

test('revisión: confirmar con categoría, crear regla (se aplica a los pendientes del mismo comercio) y duplicado reversible', async () => {
  const t = await setup();
  await addBbva(t);
  const post = (text, off) => t.insertRaw({ package: 'com.bancomer.mbanking', post_time: NOW - off, title: 'Compra con TDD', text });
  post('Compra con TDD en OXXO CENTRO $50.00 27 noviembre 09:00h', 5 * 3600000);
  post('Compra con TDD en OXXO CENTRO $60.00 27 noviembre 10:00h', 4 * 3600000);
  post('Compra con TDD en OXXO CENTRO $70.00 27 noviembre 11:00h', 3 * 3600000);
  await t.svc.processNow({ now: NOW });
  let queue = await t.svc.loadReviewQueue({ now: NOW });
  const ox = queue.items.filter((i) => i.movement.merchant_norm === 'OXXO CENTRO');
  assert.equal(ox.length, 3);
  assert.ok(ox.every((i) => i.kind === 'uncategorized' || i.kind === 'review'));
  const cat = queue.categories.find((c) => c.label === 'Súper');
  const first = ox[0];
  const r = await t.svc.createRuleFromMovement(first.movement.id, { categoryId: cat.id, now: NOW });
  assert.equal(r.applied, 3);
  assert.deepEqual(r.rule.match, { merchantEquals: 'OXXO CENTRO' });
  await t.svc.confirmReview(first, { categoryId: cat.id, now: NOW });
  assert.equal((await q(t, "SELECT COUNT(*) n FROM movements WHERE category_id=? AND merchant_norm='OXXO CENTRO'", [cat.id]))[0].n, 3);
  const listed = await t.svc.listRules();
  assert.match(listed.rules[0].sentence, /Si el comercio es OXXO CENTRO, la categoría será Súper/);
  await t.svc.setRuleEnabled(r.rule.id, false);
  assert.equal((await repo.rules.getRule(t.db, r.rule.id)).enabled, 0);
  // duplicado: sale de la cola y se puede deshacer
  queue = await t.svc.loadReviewQueue({ now: NOW });
  const any = queue.items[0];
  if (any) {
    const undo = await t.svc.markDuplicate(any, { now: NOW });
    assert.equal((await q(t, 'SELECT status FROM movements WHERE id=?', [any.movement.id]))[0].status, 'reversed');
    await t.svc.restore(undo, { now: NOW });
    assert.notEqual((await q(t, 'SELECT status FROM movements WHERE id=?', [any.movement.id]))[0].status, 'reversed');
  }
});

test('sugerencia de regla tras 2 correcciones iguales del mismo comercio', async () => {
  const t = await setup();
  const { accounts: [a] } = await addBbva(t);
  const [, c2] = await repo.categories.listCategories(t.db, { kind: 'expense' });
  const mk = () => t.svc.createManual({ type: 'expense', amountCents: 5000, accountId: a.id, text: 'Cafebrería', occurredAt: NOW - 1000 }, { now: NOW });
  const m1 = await mk(); const m2 = await mk();
  assert.equal((await t.svc.editMovement(m1.id, { categoryId: c2.id })).suggestion, null);
  const r2 = await t.svc.editMovement(m2.id, { categoryId: c2.id });
  assert.ok(r2.suggestion);
  assert.equal(r2.suggestion.match.merchantEquals, 'CAFEBRERIA');
  await t.svc.createLearnedRule(r2.suggestion);
  assert.equal((await t.svc.ruleSuggestionFor('CAFEBRERIA')), null); // ya cubierta
});

test('ingreso por clasificar: reembolso → kind refund; sueldo cuenta como ingreso', async () => {
  const t = await setup();
  await addBbva(t);
  await seedRealNotices(t);
  await t.svc.processNow({ now: NOW });
  let queue = await t.svc.loadReviewQueue({ now: NOW });
  const inc = queue.items.find((i) => i.isIncome);
  assert.ok(inc);
  await t.svc.confirmReview(inc, { incomeType: 'salary', now: NOW });
  assert.equal((await t.svc.loadHome()).incomeInCents, 50000);
  const t2 = await setup(); await addBbva(t2); await seedRealNotices(t2); await t2.svc.processNow({ now: NOW });
  const inc2 = (await t2.svc.loadReviewQueue({ now: NOW })).items.find((i) => i.isIncome);
  await t2.svc.confirmReview(inc2, { incomeType: 'refund', now: NOW });
  const mv = (await q(t2, 'SELECT kind, income_type FROM movements WHERE id=?', [inc2.movement.id]))[0];
  assert.deepEqual({ ...mv }, { kind: 'refund', income_type: null });
});

test('transferencia propia desde un movimiento crea la pata contraria y sale del gasto', async () => {
  const t = await setup();
  const { accounts: [a] } = await addBbva(t);
  const [cash] = (await t.svc.loadAccounts()).accounts.filter((x) => x.kind === 'cash');
  const m = await t.svc.createManual({ type: 'expense', amountCents: 20000, accountId: a.id, text: 'Retiro', occurredAt: NOW - 1000 }, { now: NOW });
  assert.equal((await t.svc.loadHome()).spentCents, 20000);
  await t.svc.markOwnTransfer(m.id, { otherAccountId: cash.id, now: NOW });
  assert.equal((await t.svc.loadHome()).spentCents, 0);
  const legs = await q(t, 'SELECT * FROM movements WHERE transfer_group_id IS NOT NULL');
  assert.equal(legs.length, 2);
  const undo = await t.svc.softDelete(m.id);
  assert.equal(undo.items.length, 2); // borra ambas patas
});

test('salud de captura: semáforo, avisos sin interpretar, reintentar y descartar', async () => {
  const status = { enabledInSettings: true, connectedNow: true, lastConnectedAt: NOW - 1000, lastDisconnectedAt: 0, lastPostedAt: NOW - 3600000 };
  const native = { listenerStatus: () => JSON.stringify(status), openAutostartSettings: () => JSON.stringify({ ok: true, opened: 'autostart' }) };
  const t = await setup({ native });
  await addBbva(t);
  t.insertRaw({ package: 'com.bancomer.mbanking', post_time: NOW - 5000, title: 'BBVA', text: 'Mensaje raro sin monto' });
  await t.svc.processNow({ now: NOW });
  let h = await t.svc.loadHealth({ now: NOW });
  assert.equal(h.state.level, 'ok');
  assert.equal(h.failed.length, 1);
  assert.equal(h.counts.failed, 1);
  assert.deepEqual(t.svc.openSetting('autostart'), { ok: true, opened: 'autostart' });
  assert.equal(t.svc.openSetting('battery'), null); // el puente no lo ofrece: devuelve null, la vista avisa
  const r = await t.svc.retryRaw(h.failed[0].id, { now: NOW });
  assert.equal(r.processed, 1);
  await t.svc.dismissRaw(h.failed[0].id, { now: NOW });
  h = await t.svc.loadHealth({ now: NOW });
  assert.equal(h.failed.length, 0);
  assert.equal(captureState({ enabledInSettings: false }, NOW).level, 'off');
  assert.equal(captureState({ enabledInSettings: true, connectedNow: false }, NOW).level, 'warn');
  assert.equal(captureState(null, NOW).level, 'unknown');
});

test('ajustes: presupuesto, preferencias y bloqueo', async () => {
  const calls = [];
  const native = { setLockEnabled: (v) => { calls.push(v); return '{"ok":true}'; }, isLockEnabled: () => '{"ok":true,"enabled":true}' };
  const t = await setup({ native });
  const s = await t.svc.saveBudget({ capCents: 1500000, goalCents: 500000, incomeCents: 2000000 });
  assert.equal(s.capCents, 1500000);
  await assert.rejects(t.svc.saveBudget({ capCents: -1 }));
  assert.equal((await t.svc.setPref('reduceMotion', true)).reduceMotion, true);
  assert.equal((await t.svc.setPref('fontScale', 1.3)).fontScale, 1.3);
  await assert.rejects(t.svc.setPref('otra', 1));
  await t.svc.setLock(true);
  assert.deepEqual(calls, [true]);
  assert.equal((await t.svc.loadSettings()).lockEnabled, true);
  assert.equal((await t.svc.backup()).path, ':memory:');
});

test('asistente local cita su consulta', async () => {
  const t = await setup();
  await addBbva(t);
  const r = await t.svc.ask('¿Cuánto gasté este mes?', { now: NOW });
  assert.match(r.answer, /Gastaste/);
  assert.ok(r.queryUsed.intent);
});

test('textos de lib: razones y reglas', () => {
  assert.match(reasonsSummary(['low_confidence', 'possible_duplicate']), /^Se parece a otro/);
  assert.match(reasonsSummary([]), /categoría/);
  const cats = new Map(); const accs = new Map();
  assert.match(ruleSentence({ match: { merchantContains: 'uber' }, action: { setIsSaving: true } }, { categories: cats, accounts: accs }), /contiene "uber"/);
});

test('modo demostración: mismas formas que el servicio real', async () => {
  const d = createDemoServices({ clock: () => NOW });
  const home = await d.loadHome({ now: NOW });
  assert.ok(home.budgetCents > 0 && home.todayRows.length >= 0);
  const mv = await d.loadMovements({ year: 2026, month: 11, now: NOW });
  assert.ok(mv.groups.length > 0);
  const detail = await d.getMovementDetail(mv.groups[0].rows[0].id, { now: NOW });
  assert.ok(detail.movement.id);
  const rq = await d.loadReviewQueue({ now: NOW });
  assert.ok(rq.items.length > 0);
  assert.ok((await d.ask('¿Cuánto gasté este mes?', { now: NOW })).answer);
  assert.equal(d.mode, 'demo');
});

test('smoke de importación: todas las vistas y el arranque cargan sin DOM', async () => {
  for (const f of ['inicio', 'movimientos', 'detalle', 'captura', 'revision', 'cuentas', 'ajustes', 'salud', 'reglas', 'presupuestos', 'mas', 'asistente', 'onboarding']) {
    const m = await import(`../../app/js/views/${f}.js`);
    assert.ok(Object.keys(m).length > 0, f);
  }
  const { buildRoutes } = await import('../../app/js/app/routes.js');
  const routes = buildRoutes({ services: {}, now: () => NOW });
  for (const p of ['/inicio', '/movimientos', '/presupuestos', '/revision', '/cuentas', '/cuentas/:id', '/ajustes', '/ajustes/captura', '/ajustes/reglas', '/bienvenida']) assert.equal(typeof routes[p].render, 'function', p);
  const { MAS_ITEMS } = await import('../../app/js/views/mas.js');
  for (const it of MAS_ITEMS) assert.ok(routes[it.href.slice(1).split('?')[0]] || routes[it.href.slice(1)], it.href);
  const { DEFAULT_ACCOUNT_ROWS, DEFAULT_BUDGET } = await import('../../app/js/views/onboarding.js');
  assert.equal(DEFAULT_ACCOUNT_ROWS[0].last4, '1428');
  assert.equal(DEFAULT_BUDGET.capCents, 2000000);
  void at; void realNotices;
});
