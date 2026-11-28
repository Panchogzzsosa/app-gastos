import test from 'node:test';
import assert from 'node:assert/strict';
import { computeHomeSummary, daysRemaining } from '../../app/js/ledger/summary.js';
import { acct, at, mv, NOV, resetSeq } from './helpers/factory.js';

const base = { range: NOV, now: at(2026, 11, 20, 10), capCents: 2000000 };

test('gasto: expense suma, refund resta, transfer/card_payment/adjustment/is_saving/reversed no cuentan', () => {
  resetSeq();
  const movements = [
    mv({ amount_cents: 100000 }), mv({ kind: 'refund', direction: 'in', amount_cents: 20000 }),
    mv({ kind: 'transfer', amount_cents: 500000 }), mv({ kind: 'card_payment', amount_cents: 300000 }),
    mv({ kind: 'adjustment', amount_cents: 999 }), mv({ amount_cents: 7000, is_saving: 1 }), mv({ amount_cents: 5000, status: 'reversed' }),
    mv({ amount_cents: 3000, status: 'review' }), mv({ amount_cents: 2500, status: 'pending' }),
  ];
  const s = computeHomeSummary({ ...base, movements });
  assert.equal(s.gastadoCents, 100000 - 20000 + 2500);
});
test('queda = tope - gastado - comprometido; también sin restar; ritmo sobre días restantes incluyendo hoy', () => {
  const movements = [mv({ amount_cents: 500000 })];
  const s = computeHomeSummary({ ...base, movements, commitments: [{ amount_cents: 100000 }, { amount_cents: 80000, countsAgainstBudget: false }] });
  assert.equal(s.quedaSinComprometerCents, 1500000);
  assert.equal(s.comprometidoProximoCents, 100000);
  assert.equal(s.pagosProximosCents, 180000);
  assert.equal(s.quedaCents, 1400000);
  assert.equal(s.diasRestantes, 11); // 20..30 nov
  assert.equal(s.ritmoDiarioCents, Math.floor(1400000 / 11));
  assert.equal(s.porcentajeUsado, 25);
});
test('último día del mes y fuera de rango: nunca divide entre cero', () => {
  assert.equal(daysRemaining(NOV, at(2026, 11, 30, 23, 59)), 1);
  assert.equal(daysRemaining(NOV, at(2026, 12, 15)), 1);
  const s = computeHomeSummary({ ...base, now: at(2026, 12, 15), movements: [] });
  assert.ok(Number.isFinite(s.ritmoDiarioCents));
  const z = computeHomeSummary({ ...base, capCents: 0, movements: [mv({ amount_cents: 100 })] });
  assert.equal(z.porcentajeUsado, null); assert.equal(z.ritmoDiarioCents, 0); assert.equal(z.sobregirado, true);
});
test('tope derivado: ingreso esperado - meta de ahorro; sin base = null', () => {
  const s = computeHomeSummary({ range: NOV, now: base.now, expectedIncomeCents: 3000000, savingsGoalCents: 1000000, movements: [] });
  assert.equal(s.tope, 2000000);
  assert.equal(computeHomeSummary({ range: NOV, now: base.now, movements: [] }).quedaCents, null);
});
test('ingresos solo salary+other; loan y unclassified no son ingreso; unclassified en porClasificar', () => {
  const movements = [
    mv({ kind: 'income', direction: 'in', income_type: 'salary', amount_cents: 1500000 }), mv({ kind: 'income', direction: 'in', income_type: 'other', amount_cents: 10000 }),
    mv({ kind: 'income', direction: 'in', income_type: 'loan', amount_cents: 500000 }),
    mv({ kind: 'income', direction: 'in', income_type: 'unclassified', status: 'review', amount_cents: 77700 }),
  ];
  const s = computeHomeSummary({ ...base, movements });
  assert.equal(s.ingresosDelMes, 1510000);
  assert.deepEqual(s.porClasificar, { count: 1, totalCents: 77700 });
  assert.equal(s.gastadoCents, 0);
});
test('ahorrado: una pata por grupo; saldo disponible; gastos de hoy; sin categoría', () => {
  const movements = [
    mv({ kind: 'transfer', is_saving: 1, account_id: 1, transfer_group_id: 'g1', amount_cents: 200000 }),
    mv({ kind: 'transfer', is_saving: 1, account_id: 2, direction: 'in', transfer_group_id: 'g1', amount_cents: 200000 }),
    mv({ kind: 'transfer', is_saving: 1, transfer_group_id: 'g2', amount_cents: 50000 }),
    mv({ amount_cents: 9000, occurred_at: at(2026, 11, 20, 8), category_id: 3 }), mv({ amount_cents: 1000, occurred_at: at(2026, 11, 20, 9) }),
  ];
  const accounts = [acct({ id: 1, opening_balance_cents: 1000000 }), acct({ id: 2, kind: 'savings' })];
  const s = computeHomeSummary({ ...base, movements, accounts });
  assert.equal(s.ahorradoCents, 250000);
  assert.equal(s.gastadoCents, 10000);
  assert.equal(s.gastosDeHoy, 10000);
  assert.deepEqual(s.sinCategoria, { count: 1, totalCents: 1000 });
  assert.equal(s.saldoDisponible, 1000000 - 200000 - 50000 - 10000);
  assert.equal(s.saldoAhorroCents, 200000);
});
test('cargo 23:59 del último día cae en el mes; 00:01 del siguiente no', () => {
  const movements = [mv({ amount_cents: 1000, occurred_at: at(2026, 11, 30, 23, 59) }), mv({ amount_cents: 5000, occurred_at: at(2026, 12, 1, 0, 1) })];
  assert.equal(computeHomeSummary({ ...base, movements }).gastadoCents, 1000);
  const dic = { start: NOV.end, end: at(2027, 1, 1, 0) };
  assert.equal(computeHomeSummary({ ...base, range: dic, now: at(2026, 12, 2), movements }).gastadoCents, 5000);
});
