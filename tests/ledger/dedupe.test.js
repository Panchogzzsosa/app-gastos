import test from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicate, mergeFields } from '../../app/js/ledger/dedupe.js';
import { at } from './helpers/factory.js';

const T0 = at(2026, 11, 10, 12, 0), MIN = 60000;
const n = (o) => ({ kind: 'CARGO_TARJETA', accountId: 1, amountCents: 3000, direction: 'out', merchantNorm: 'CAFE', occurredAt: T0, ...o });

test('tipos distintos, misma cuenta/monto, comercio igual dentro de 10 min: fusiona', () => {
  const r = findDuplicate(n({ kind: 'CARGO_CUENTA', occurredAt: T0 + 8 * MIN }), [{ id: 1, ...n({}) }]);
  assert.equal(r.action, 'merge'); assert.equal(r.target.id, 1);
});
test('sin comercio coincidente solo 2 min; entre 2 y 10 min es duda', () => {
  const e = { id: 1, ...n({ merchantNorm: null }) };
  assert.equal(findDuplicate(n({ kind: 'CARGO_CUENTA', merchantNorm: null, occurredAt: T0 + 90000 }), [e]).action, 'merge');
  const r = findDuplicate(n({ kind: 'CARGO_CUENTA', merchantNorm: null, occurredAt: T0 + 5 * MIN }), [e]);
  assert.equal(r.action, 'possible_duplicate'); assert.equal(r.reason, 'weak_match');
});
test('dos cafés de $30 (mismo tipo) NO se fusionan ni abren duda', () => {
  const r = findDuplicate(n({ occurredAt: T0 + MIN }), [{ id: 1, ...n({}) }]);
  assert.equal(r.action, 'none');
});
test('fuera de 10 min, otra cuenta, otro monto o dirección: none; cuenta desconocida sí compara', () => {
  const e = { id: 1, ...n({}) };
  const c = n({ kind: 'CARGO_CUENTA' });
  assert.equal(findDuplicate({ ...c, occurredAt: T0 + 11 * MIN }, [e]).action, 'none');
  assert.equal(findDuplicate({ ...c, accountId: 2 }, [e]).action, 'none');
  assert.equal(findDuplicate({ ...c, amountCents: 3001 }, [e]).action, 'none');
  assert.equal(findDuplicate({ ...c, accountId: null }, [e]).action, 'merge');
});
test('ambigüedad o movimiento manual: se conservan ambos con duda', () => {
  const c = n({ kind: 'CARGO_CUENTA' });
  assert.equal(findDuplicate(c, [{ id: 1, ...n({}) }, { id: 2, ...n({}) }]).action, 'possible_duplicate');
  assert.equal(findDuplicate(c, [{ id: 3, ...n({ kind: null }), source: 'manual' }]).action, 'possible_duplicate');
});
test('un movimiento ya fusionado con CARGO_CUENTA no absorbe otro CARGO_CUENTA', () => {
  const e = { id: 1, ...n({}), kinds: ['CARGO_TARJETA', 'CARGO_CUENTA'] };
  assert.equal(findDuplicate(n({ kind: 'CARGO_CUENTA', occurredAt: T0 + MIN }), [e]).action, 'none');
});
test('mergeFields conserva comercio del primero y la hora más precisa', () => {
  const f = mergeFields({ merchantNorm: 'CAFE', occurredAt: 1, dateConfidence: 'medium', accountId: null }, { merchantNorm: 'X', occurredAt: 2, dateConfidence: 'high', accountId: 4 });
  assert.deepEqual(f, { merchantNorm: 'CAFE', occurredAt: 2, dateConfidence: 'high', accountId: 4 });
});
