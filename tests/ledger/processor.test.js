import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import { processPending, reconcileRecent, statusForReason } from '../../app/js/ledger/processor.js';
import { at } from './helpers/factory.js';

const NOW = at(2026, 11, 23, 18, 0);
const PKG = 'com.bancomer.mbanking';
const NOT = { cuenta: (amt = '1,500.00') => ({ title: 'Aviso de cargo en tu cuenta', text: `Tienes un cargo a tu cuenta *1428 de $${amt}. Abre para más detalles. 23 de noviembre de 2026, 17:42 h` }) };

async function setup() {
  const t = await makeTestDb();
  await t.db.exec(`INSERT INTO accounts (name, kind, bank, last4, opening_balance_cents, opening_date, created_at) VALUES ('BBVA débito','debit','bbva','1428',0,0,0)`, []);
  await t.db.exec(`INSERT INTO accounts (name, kind, bank, last4, opening_balance_cents, opening_date, created_at) VALUES ('Ahorro','savings','bbva','9999',0,0,0)`, []);
  return t;
}
// Parser falso controlado para aislar el procesador de los textos.
const fake = (cands) => ({ parseRaw: (raw) => (cands[raw.text] ? (cands[raw.text].reason ? { candidate: null, reason: cands[raw.text].reason } : { candidate: cands[raw.text], parserId: 'fake' }) : { candidate: null, reason: 'unparsed' }), isSensitive: (raw) => /otp/i.test(raw.text) });
const cand = (o) => ({ bank: 'bbva', kind: 'CARGO_TARJETA', direction: 'out', amountCents: 3000, currency: 'MXN', merchantRaw: 'CAFE', merchantNorm: 'CAFE', accountLast4: '1428', occurredAt: NOW - 3600000, dateConfidence: 'high', confidence: 0.9, parserVersion: 1, ...o });
const all = (t, sql) => t.db.query(sql, []);

test('con parsers reales: cargo a cuenta sin comercio → pending + review no_merchant; capturedAt = post_time', async () => {
  const t = await setup();
  const post = at(2026, 11, 23, 17, 43);
  t.insertRaw({ package: PKG, post_time: post, ...NOT.cuenta() });
  const r = await processPending({ db: t.db, now: NOW });
  assert.equal(r.parsed, 1);
  const [m] = await all(t, 'SELECT * FROM movements');
  assert.equal(m.status, 'pending'); assert.equal(m.kind, 'expense'); assert.equal(m.amount_cents, 150000); assert.equal(m.captured_at, post); assert.ok(m.account_id);
  const [ri] = await all(t, 'SELECT * FROM review_items');
  assert.ok(JSON.parse(ri.reasons_json).includes('no_merchant'));
  assert.equal((await all(t, 'SELECT process_status FROM raw_notifications'))[0].process_status, 'parsed');
});
test('reprocesar es idempotente (también con el crudo desmarcado)', async () => {
  const t = await setup();
  const id = t.insertRaw({ package: PKG, text: 'x1' });
  const p = fake({ x1: cand({}) });
  await processPending({ db: t.db, now: NOW, ...p });
  t.raw.exec(`UPDATE raw_notifications SET processed_at = NULL, process_status = NULL WHERE id = ${id}`);
  await processPending({ db: t.db, now: NOW + 1, ...p });
  assert.equal((await all(t, 'SELECT COUNT(*) n FROM movements'))[0].n, 1);
  assert.equal((await all(t, 'SELECT COUNT(*) n FROM movement_sources'))[0].n, 1);
  assert.equal((await processPending({ db: t.db, now: NOW + 2, ...p })).processed, 0);
});
test('razones de parseRaw → process_status; sensible → ignored sin crear nada', async () => {
  assert.deepEqual(['redacted', 'unparsed', 'invalid_raw', 'sensitive', 'package_not_allowed', 'empty'].map(statusForReason), ['failed', 'failed', 'failed', 'ignored', 'ignored', 'ignored']);
  const t = await setup();
  t.insertRaw({ package: PKG, text: 'tu OTP es 123456' }); t.insertRaw({ package: PKG, text: 'raro' }); t.insertRaw({ package: PKG, text: 'red', redacted: 1 });
  const p = fake({ raro: { reason: 'unparsed' }, red: { reason: 'redacted' } });
  const r = await processPending({ db: t.db, now: NOW, ...p });
  assert.deepEqual([r.ignored, r.failed], [1, 2]);
  assert.equal((await all(t, 'SELECT COUNT(*) n FROM movements'))[0].n, 0);
  const st = (await all(t, 'SELECT process_status s FROM raw_notifications ORDER BY id')).map((x) => x.s);
  assert.deepEqual(st, ['ignored', 'failed', 'failed']);
});
test('sensible con parsers reales: no se crea movimiento', async () => {
  const t = await setup();
  t.insertRaw({ package: PKG, title: 'BBVA', text: 'Tu clave de acceso OTP es 482913' });
  const r = await processPending({ db: t.db, now: NOW });
  assert.equal(r.ignored, 1); assert.equal((await all(t, 'SELECT COUNT(*) n FROM movements'))[0].n, 0);
});
test('umbrales: ≥0.8 confirmed, 0.5–0.8 pending, <0.5 review con review_item; ABONO sin comercio nunca confirmed', async () => {
  const t = await setup();
  const texts = ['hi', 'mid', 'low', 'abono'];
  texts.forEach((x, i) => t.insertRaw({ package: PKG, text: x, post_time: NOW - 1000000 + i * 3600000 * 5 }));
  const p = fake({ hi: cand({ amountCents: 1100 }), mid: cand({ amountCents: 2200, confidence: 0.6 }), low: cand({ amountCents: 3300, confidence: 0.3 }),
    abono: cand({ kind: 'ABONO', direction: 'in', amountCents: 4400, merchantRaw: null, merchantNorm: null, confidence: 0.95 }) });
  await processPending({ db: t.db, now: NOW, ...p });
  const st = Object.fromEntries((await all(t, 'SELECT amount_cents a, status, kind, income_type FROM movements')).map((x) => [x.a, x]));
  assert.equal(st[1100].status, 'confirmed'); assert.equal(st[2200].status, 'pending'); assert.equal(st[3300].status, 'review');
  assert.equal(st[4400].status, 'pending'); assert.equal(st[4400].income_type, 'unclassified'); assert.equal(st[4400].kind, 'income');
  const reasons = (await all(t, 'SELECT reasons_json r FROM review_items')).map((x) => JSON.parse(x.r));
  assert.ok(reasons.some((r) => r.includes('no_merchant') && r.includes('unclassified_income')));
  assert.equal((await all(t, `SELECT COUNT(*) n FROM review_items WHERE movement_id IN (SELECT id FROM movements WHERE status = 'review')`))[0].n, 1);
});
test('dos cafés de $30 del mismo tipo → dos movimientos; tarjeta + aviso de cuenta → uno solo', async () => {
  const t = await setup();
  ['c1', 'c2'].forEach((x, i) => t.insertRaw({ package: PKG, text: x, post_time: NOW - 600000 + i * 60000 }));
  await processPending({ db: t.db, now: NOW, ...fake({ c1: cand({ occurredAt: NOW - 600000 }), c2: cand({ occurredAt: NOW - 540000 }) }) });
  assert.equal((await all(t, 'SELECT COUNT(*) n FROM movements'))[0].n, 2);
  assert.equal((await all(t, 'SELECT COUNT(*) n FROM review_items'))[0].n, 0);

  const t2 = await setup();
  ['tdd', 'cta'].forEach((x, i) => t2.insertRaw({ package: PKG, text: x, post_time: NOW - 600000 + i * 120000 }));
  const p = fake({ tdd: cand({ occurredAt: NOW - 600000 }), cta: cand({ kind: 'CARGO_CUENTA', merchantRaw: null, merchantNorm: null, occurredAt: NOW - 480000 }) });
  await processPending({ db: t2.db, now: NOW, ...p });
  assert.equal((await all(t2, 'SELECT COUNT(*) n FROM movements'))[0].n, 1);
  assert.equal((await all(t2, 'SELECT COUNT(*) n FROM movement_sources'))[0].n, 2);
  assert.equal((await all(t2, 'SELECT merchant_norm m FROM movements'))[0].m, 'CAFE');
});
test('duda de duplicado: se conservan ambos con review possible_duplicate', async () => {
  const t = await setup();
  ['tdd', 'cta'].forEach((x, i) => t.insertRaw({ package: PKG, text: x, post_time: NOW - 900000 + i * 300000 }));
  await processPending({ db: t.db, now: NOW, ...fake({ tdd: cand({ merchantNorm: null, merchantRaw: null, occurredAt: NOW - 900000 }), cta: cand({ kind: 'CARGO_CUENTA', merchantNorm: null, merchantRaw: null, occurredAt: NOW - 600000 }) }) });
  assert.equal((await all(t, 'SELECT COUNT(*) n FROM movements'))[0].n, 2);
  assert.ok((await all(t, 'SELECT reasons_json r FROM review_items')).some((x) => x.r.includes('possible_duplicate')));
});
test('reglas: categoría con historial actor=rule y hits++; ignore no crea movimiento; cuenta sin alias → account_unmapped', async () => {
  const t = await setup();
  await t.db.exec(`INSERT INTO categories (name, kind, system, sort) VALUES ('Café','expense',0,0)`, []);
  await t.db.exec(`INSERT INTO rules (priority, match_json, action_json, source, created_at) VALUES (100,'{"merchantEquals":"CAFE"}','{"setCategoryId":1}','user',0)`, []);
  await t.db.exec(`INSERT INTO rules (priority, match_json, action_json, source, created_at) VALUES (100,'{"merchantEquals":"SPAM"}','{"ignore":true}','user',0)`, []);
  ['a', 'b', 'c'].forEach((x, i) => t.insertRaw({ package: PKG, text: x, post_time: NOW - 100000 + i }));
  const p = fake({ a: cand({}), b: cand({ merchantNorm: 'SPAM', merchantRaw: 'SPAM', amountCents: 999 }), c: cand({ amountCents: 777, merchantNorm: 'OTRO', accountLast4: '0000' }) });
  const r = await processPending({ db: t.db, now: NOW, ...p });
  assert.equal(r.ignored, 1);
  const rows = await all(t, 'SELECT * FROM movements ORDER BY id');
  assert.equal(rows.length, 2); assert.equal(rows[0].category_id, 1); assert.equal(rows[1].account_id, null);
  assert.equal((await all(t, `SELECT COUNT(*) n FROM movement_history WHERE actor='rule' AND field='category_id'`))[0].n, 1);
  assert.equal((await all(t, 'SELECT hits FROM rules WHERE id = 1'))[0].hits, 1);
  assert.ok((await all(t, 'SELECT reasons_json r FROM review_items')).some((x) => x.r.includes('account_unmapped')));
});
test('conciliación: pago de TDC y traspaso propio se emparejan sin crear gasto; reprocesar no cambia', async () => {
  const t = await setup();
  await t.db.exec(`INSERT INTO accounts (name, kind, last4, opening_balance_cents, opening_date, statement_day, payment_due_day, created_at) VALUES ('TDC','credit','5555',0,0,10,30,0)`, []);
  const ins = (o) => t.db.exec(`INSERT INTO movements (kind,status,account_id,direction,amount_cents,occurred_at,captured_at,source,income_type,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'system',?,0,0)`,
    [o.kind, o.status, o.acc, o.dir, o.amt, o.at, o.at, o.it ?? null]);
  await ins({ kind: 'card_payment', status: 'confirmed', acc: 2, dir: 'out', amt: 50000, at: NOW - 7200000 });
  await ins({ kind: 'income', status: 'review', acc: 4, dir: 'in', amt: 50000, at: NOW - 7000000, it: 'unclassified' });
  assert.ok((await reconcileRecent({ db: t.db, now: NOW })) > 0);
  const rows = await all(t, 'SELECT kind, transfer_group_id g, status, income_type FROM movements');
  assert.ok(rows.every((r) => r.kind === 'card_payment' && r.g && r.status === 'confirmed' && r.income_type === null));
  assert.equal(await reconcileRecent({ db: t.db, now: NOW }), 0);
});
test('candado: segunda ejecución simultánea se omite', async () => {
  const t = await setup();
  t.insertRaw({ package: PKG, text: 'x' });
  const p = fake({ x: cand({}) });
  const [a, b] = await Promise.all([processPending({ db: t.db, now: NOW, ...p }), processPending({ db: t.db, now: NOW, ...p })]);
  assert.ok([a, b].some((r) => r.skipped));
  assert.equal((await all(t, 'SELECT COUNT(*) n FROM movements'))[0].n, 1);
  assert.equal((await all(t, `SELECT COUNT(*) n FROM settings WHERE key='processor_lock'`))[0].n, 0);
});
