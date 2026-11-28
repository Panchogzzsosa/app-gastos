import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import { processPending } from '../../app/js/ledger/processor.js';

test('el procesador guarda notice_kind del parser en el movimiento', async () => {
  const t = await makeTestDb();
  const P = 'com.bancomer.mbanking';
  t.insertRaw({ package: P, sbn_key: 'a', post_time: Date.UTC(2026, 10, 24, 16, 45), received_at: 1,
    title: 'Compra con TDD', text: 'Compra con TDD en EBANX 1*SHEIN1 $184.71 24 noviembre 10:43h' });
  t.insertRaw({ package: P, sbn_key: 'c', post_time: Date.UTC(2026, 10, 26, 20, 51), received_at: 2,
    title: 'BBVA', text: 'Abono a tu cuenta *51428 de $500.00' });
  await processPending({ db: t.db, now: Date.UTC(2026, 10, 27, 18), limit: 10 });
  const rows = await t.db.query('SELECT merchant_norm, notice_kind FROM movements ORDER BY id');
  assert.deepEqual(rows.map((r) => r.notice_kind), ['CARGO_TARJETA', 'ABONO']);
});
