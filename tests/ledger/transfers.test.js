import test from 'node:test';
import assert from 'node:assert/strict';
import { detectReversals, linkRefunds, pairTransfers } from '../../app/js/ledger/transfers.js';
import { computeHomeSummary } from '../../app/js/ledger/summary.js';
import { accountBalance } from '../../app/js/ledger/balances.js';
import { acct, at, mv, NOV, resetSeq } from './helpers/factory.js';

const accounts = [acct({ id: 1 }), acct({ id: 2, kind: 'savings' }), acct({ id: 3, kind: 'credit', opening_balance_cents: 0 })];
const apply = (list, patches) => list.map((m) => { const p = patches.find((x) => x.id === m.id); return p ? { ...m, ...p.changes } : m; });

test('traspaso propio: empareja dos patas, mismo grupo, no es gasto ni ingreso, suma cero', () => {
  resetSeq();
  const o = mv({ kind: 'transfer', amount_cents: 100000, account_id: 1 });
  const i = mv({ kind: 'income', income_type: 'unclassified', status: 'review', direction: 'in', amount_cents: 100000, account_id: 2, occurred_at: o.occurred_at + 3600000 });
  const r = pairTransfers([o, i], accounts);
  assert.equal(r.pairs.length, 1); assert.equal(r.pairs[0].suggestSaving, true);
  const list = apply([o, i], r.patches);
  assert.equal(list[0].transfer_group_id, list[1].transfer_group_id);
  assert.ok(list.every((m) => m.kind === 'transfer' && m.income_type === null && m.status === 'confirmed'));
  const s = computeHomeSummary({ range: NOV, now: at(2026, 11, 20), capCents: 1, movements: list, accounts });
  assert.equal(s.gastadoCents, 0); assert.equal(s.ingresosDelMes, 0);
  const net = list.reduce((a, m) => a + (m.direction === 'in' ? m.amount_cents : -m.amount_cents), 0);
  assert.equal(net, 0);
  assert.equal(pairTransfers(list, accounts).pairs.length, 0); // idempotente
});
test('fuera de ±1 día, mismo cuenta, otro monto o empate ambiguo: no empareja', () => {
  const o = mv({ kind: 'transfer', amount_cents: 500, account_id: 1 });
  const far = mv({ kind: 'transfer', direction: 'in', amount_cents: 500, account_id: 2, occurred_at: o.occurred_at + 25 * 3600000 });
  const same = mv({ kind: 'transfer', direction: 'in', amount_cents: 500, account_id: 1 });
  assert.equal(pairTransfers([o, far, same], accounts).pairs.length, 0);
  const a = mv({ kind: 'transfer', direction: 'in', amount_cents: 500, account_id: 2 }), b = mv({ kind: 'transfer', direction: 'in', amount_cents: 500, account_id: 3 });
  const r = pairTransfers([o, a, b], accounts);
  assert.equal(r.pairs.length, 0); assert.equal(r.ambiguous.length, 1);
});
test('compra con TDC + pago de TDC = un solo gasto; el pago deja saldo de tarjeta en cero', () => {
  resetSeq();
  const compra = mv({ account_id: 3, amount_cents: 80000, occurred_at: at(2026, 11, 5) });
  const pagoOut = mv({ kind: 'card_payment', account_id: 1, amount_cents: 80000, occurred_at: at(2026, 11, 18) });
  const abono = mv({ kind: 'income', income_type: 'unclassified', status: 'review', direction: 'in', account_id: 3, amount_cents: 80000, occurred_at: at(2026, 11, 18, 12, 5) });
  const r = pairTransfers([compra, pagoOut, abono], accounts);
  assert.equal(r.pairs[0].kind, 'card_payment');
  const list = apply([compra, pagoOut, abono], r.patches);
  const antes = computeHomeSummary({ range: NOV, now: at(2026, 11, 25), capCents: 1000000, movements: [compra] }).gastadoCents;
  const despues = computeHomeSummary({ range: NOV, now: at(2026, 11, 25), capCents: 1000000, movements: list, accounts }).gastadoCents;
  assert.equal(antes, 80000); assert.equal(despues, 80000);
  assert.equal(accountBalance(accounts[2], list), 0);
  assert.equal(accountBalance(accounts[0], list), -80000);
});
test('devolución vinculada: refund_of, resta del gasto, no es ingreso', () => {
  resetSeq();
  const compra = mv({ merchant_norm: 'AMAZON', amount_cents: 90000, category_id: 4, occurred_at: at(2026, 11, 2) });
  const dev = mv({ kind: 'income', income_type: 'unclassified', status: 'review', direction: 'in', amount_cents: 90000, merchant_norm: 'AMAZON', occurred_at: at(2026, 11, 12) });
  const p = linkRefunds([compra, dev]);
  assert.equal(p.length, 1); assert.equal(p[0].changes.refund_of, compra.id); assert.equal(p[0].changes.kind, 'refund');
  const s = computeHomeSummary({ range: NOV, now: at(2026, 11, 20), capCents: 1, movements: apply([compra, dev], p) });
  assert.equal(s.gastadoCents, 0); assert.equal(s.ingresosDelMes, 0);
  // parcial no excede el original; sin comercio y ambiguo no se vincula
  const d2 = mv({ kind: 'income', income_type: 'unclassified', direction: 'in', amount_cents: 95000, merchant_norm: 'AMAZON', occurred_at: at(2026, 11, 12) });
  assert.equal(linkRefunds([compra, d2]).length, 0);
});
test('reverso: cargo y abono casi inmediatos del mismo monto → ambos reversed; neto cero', () => {
  resetSeq();
  const c = mv({ amount_cents: 12345, occurred_at: at(2026, 11, 9, 10, 0) });
  const a = mv({ kind: 'income', income_type: 'unclassified', status: 'review', direction: 'in', amount_cents: 12345, occurred_at: at(2026, 11, 9, 10, 3) });
  const late = mv({ kind: 'income', income_type: 'unclassified', direction: 'in', amount_cents: 12345, occurred_at: at(2026, 11, 9, 14, 0) });
  const p = detectReversals([c, a, late]);
  assert.deepEqual(p.map((x) => x.id).sort(), [c.id, a.id].sort());
  const list = apply([c, a], p);
  assert.equal(computeHomeSummary({ range: NOV, now: at(2026, 11, 20), capCents: 1, movements: list }).gastadoCents, 0);
  assert.equal(accountBalance(acct(), list), 0);
});
test('abono unclassified no cuenta como ingreso ni gasto', () => {
  const a = mv({ kind: 'income', income_type: 'unclassified', status: 'review', direction: 'in', amount_cents: 999900 });
  const s = computeHomeSummary({ range: NOV, now: at(2026, 11, 20), capCents: 1, movements: [a] });
  assert.equal(s.ingresosDelMes, 0); assert.equal(s.gastadoCents, 0); assert.equal(s.porClasificar.count, 1);
});
