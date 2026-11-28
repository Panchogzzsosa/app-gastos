// Pruebas de propiedades con PRNG de semilla fija (reproducibles).
import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../../app/js/core/money.js';
import { computeHomeSummary } from '../../app/js/ledger/summary.js';
import { accountBalance } from '../../app/js/ledger/balances.js';
import { pairTransfers } from '../../app/js/ledger/transfers.js';
import { spendSigned, spendParts } from '../../app/js/ledger/semantics.js';
import { acct, at, mv, NOV, resetSeq, rng } from './helpers/factory.js';

const int = (r, a, b) => a + Math.floor(r() * (b - a + 1));

test('Σ splits = total para divisiones aleatorias (allocate)', () => {
  const r = rng(1);
  for (let i = 0; i < 500; i++) {
    const total = int(r, 1, 5000000), n = int(r, 1, 8), w = Array.from({ length: n }, () => int(r, 1, 100));
    const parts = allocate(total, w);
    assert.equal(parts.reduce((a, b) => a + b, 0), total);
    const m = mv({ amount_cents: total, splits: parts.map((p, k) => ({ category_id: k, amount_cents: p })).filter((s) => s.amount_cents > 0) });
    assert.equal(spendParts(m).reduce((a, p) => a + p.cents, 0), spendSigned(m));
  }
});
test('saldo = inicial + movimientos con signo; transferencias suman cero; pagar TDC no cambia el gasto', () => {
  const r = rng(42);
  for (let round = 0; round < 100; round++) {
    resetSeq();
    const accounts = [acct({ id: 1, opening_balance_cents: int(r, 0, 1e7) }), acct({ id: 2, kind: 'savings', opening_balance_cents: int(r, 0, 1e6) }), acct({ id: 3, kind: 'credit' })];
    const movs = [];
    let t = at(2026, 11, 1, 8);
    for (let k = 0; k < int(r, 5, 40); k++) {
      t += int(r, 1, 20) * 3600000; if (t >= NOV.end - 86400000) break;
      const roll = r(), amt = int(r, 100, 500000);
      if (roll < 0.5) movs.push(mv({ account_id: r() < 0.5 ? 1 : 3, amount_cents: amt, occurred_at: t, category_id: int(r, 1, 4) }));
      else if (roll < 0.7) movs.push(mv({ kind: 'refund', direction: 'in', account_id: 1, amount_cents: amt, occurred_at: t }));
      else if (roll < 0.85) { const a = 1000 * int(r, 1, 999); movs.push(mv({ kind: 'transfer', account_id: 1, amount_cents: a, occurred_at: t }), mv({ kind: 'income', income_type: 'unclassified', status: 'review', direction: 'in', account_id: 2, amount_cents: a, occurred_at: t + 60000 })); }
      else movs.push(mv({ kind: 'income', income_type: r() < 0.5 ? 'salary' : 'loan', direction: 'in', account_id: 1, amount_cents: amt, occurred_at: t }));
    }
    const summary = (list) => computeHomeSummary({ range: NOV, now: at(2026, 11, 29), capCents: 3000000, movements: list, accounts });
    // saldos
    for (const a of accounts) {
      const expected = a.opening_balance_cents + movs.filter((m) => m.account_id === a.id && m.status !== 'review').reduce((s, m) => s + (m.direction === 'in' ? m.amount_cents : -m.amount_cents), 0);
      assert.equal(accountBalance(a, movs), expected);
    }
    // emparejar transferencias no cambia gasto ni ingreso y las patas suman cero
    const pr = pairTransfers(movs, accounts);
    const paired = movs.map((m) => { const p = pr.patches.find((x) => x.id === m.id); return p ? { ...m, ...p.changes } : m; });
    const before = summary(movs), after = summary(paired);
    assert.equal(after.gastadoCents, before.gastadoCents); assert.equal(after.ingresosDelMes, before.ingresosDelMes);
    const groups = new Map();
    for (const m of paired) if (m.transfer_group_id) groups.set(m.transfer_group_id, (groups.get(m.transfer_group_id) || 0) + (m.direction === 'in' ? m.amount_cents : -m.amount_cents));
    for (const v of groups.values()) assert.equal(v, 0);
    // pagar la TDC (pata out del débito + pata in de la tarjeta) no cambia el gasto
    const pago = r() < 2 ? int(r, 1, 100000) : 0;
    const withPay = [...paired, mv({ kind: 'card_payment', account_id: 1, amount_cents: pago, occurred_at: at(2026, 11, 28) }), mv({ kind: 'card_payment', direction: 'in', account_id: 3, amount_cents: pago, occurred_at: at(2026, 11, 28) })];
    assert.equal(summary(withPay).gastadoCents, after.gastadoCents);
    assert.equal(accountBalance(accounts[0], withPay) + accountBalance(accounts[2], withPay), accountBalance(accounts[0], paired) + accountBalance(accounts[2], paired));
  }
});
test('"queda" y ritmo nunca producen NaN/Infinity (topes y fechas aleatorios, incluso 0)', () => {
  const r = rng(7);
  for (let i = 0; i < 300; i++) {
    const now = at(2026, 11, 1, 0) + int(r, -3, 40) * 86400000 + int(r, 0, 86399) * 1000;
    const s = computeHomeSummary({ range: NOV, now, capCents: r() < 0.2 ? 0 : int(r, 0, 5e6), movements: [mv({ amount_cents: int(r, 1, 6e6) })], commitments: [{ amount_cents: int(r, 0, 1e6) }] });
    for (const k of ['quedaCents', 'ritmoDiarioCents', 'diasRestantes', 'gastadoCents']) assert.ok(Number.isFinite(s[k]), k);
    assert.ok(s.diasRestantes >= 1); assert.ok(s.ritmoDiarioCents >= 0);
    assert.ok(s.porcentajeUsado === null || Number.isFinite(s.porcentajeUsado));
  }
});
