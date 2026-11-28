import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetAlerts, budgetProgress } from '../../app/js/ledger/budgets.js';
import { detectRecurring, recurringTotals, upcomingCharges } from '../../app/js/ledger/recurring.js';
import { forecastBalance } from '../../app/js/ledger/forecast.js';
import { estimateCompletion, suggestedContribution, monthsUntil } from '../../app/js/ledger/goals.js';
import { compareStrategies, minimumOnlyCost, simulatePayoff } from '../../app/js/ledger/debts.js';
import { detectAnomalies } from '../../app/js/ledger/anomalies.js';
import { acct, at, mv, NOV, resetSeq } from './helpers/factory.js';

test('presupuestos: progreso con subcategorías y divisiones, alertas 80 % y 100 %', () => {
  resetSeq();
  const cats = [{ id: 1 }, { id: 2, parent_id: 1 }, { id: 3 }];
  const movs = [mv({ category_id: 1, amount_cents: 50000 }), mv({ category_id: 2, amount_cents: 30000 }), mv({ category_id: 9, amount_cents: 60000, splits: [{ category_id: 3, amount_cents: 40000 }, { category_id: 1, amount_cents: 20000 }] })];
  const pr = budgetProgress({ budgets: [{ category_id: 1, cap_cents: 100000 }, { category_id: 3, cap_cents: 40000 }, { category_id: 4, cap_cents: 10000 }], movements: movs, range: NOV, categories: cats });
  assert.deepEqual(pr.map((p) => [p.spentCents, p.level]), [[100000, 'over'], [40000, 'over'], [0, 'ok']]);
  const p2 = budgetProgress({ budgets: [{ category_id: 1, cap_cents: 100000 }], movements: [mv({ category_id: 1, amount_cents: 80000 })], range: NOV });
  assert.equal(p2[0].level, 'warn'); assert.equal(budgetAlerts(pr)[0].level, 'over'); assert.equal(budgetAlerts(p2).length, 1);
  assert.equal(budgetProgress({ budgets: [{ category_id: 1, cap_cents: 0 }], movements: [], range: NOV })[0].level, 'ok');
});
test('recurrentes: mensual con monto aproximado; ignora comercios irregulares; totales y próximos cobros', () => {
  resetSeq();
  const net = [[2026, 8, 5], [2026, 9, 5], [2026, 10, 5], [2026, 11, 5]].map(([y, m, d], i) => mv({ merchant_norm: 'NETFLIX', amount_cents: 22900 + (i % 2) * 100, occurred_at: at(y, m, d) }));
  const rand = [[2026, 9, 1], [2026, 9, 3], [2026, 10, 27], [2026, 11, 20]].map(([y, m, d]) => mv({ merchant_norm: 'OXXO', amount_cents: 5000, occurred_at: at(y, m, d) }));
  const two = [mv({ merchant_norm: 'GYM', amount_cents: 50000, occurred_at: at(2026, 10, 1) }), mv({ merchant_norm: 'GYM', amount_cents: 50000, occurred_at: at(2026, 11, 1) })];
  const r = detectRecurring([...net, ...rand, ...two], { now: at(2026, 11, 20) });
  assert.equal(r.length, 1); assert.equal(r[0].merchantNorm, 'NETFLIX'); assert.equal(r[0].period, 'monthly');
  assert.equal(r[0].nextAt, at(2026, 12, 5, 0)); assert.equal(r[0].annualCents, r[0].amountCents * 12);
  assert.deepEqual(recurringTotals(r), { monthlyCents: r[0].monthlyCents, annualCents: r[0].annualCents, count: 1 });
  const up = upcomingCharges(r, at(2026, 11, 20), at(2027, 2, 1));
  assert.deepEqual(up.map((u) => u.dueAt), [at(2026, 12, 5, 0), at(2027, 1, 5, 0)]);
});
test('pronóstico 30/60/90: recurrentes, pago de tarjeta e ingreso; cargos con TDC salen en la fecha límite', () => {
  const card = acct({ id: 3, kind: 'credit', statement_day: 10, payment_due_day: 30 });
  const now = at(2026, 11, 20);
  const recurring = [{ merchantNorm: 'RENTA', amountCents: 800000, period: 'monthly', nextAt: at(2026, 12, 1), accountId: 1 },
    { merchantNorm: 'SPOTIFY', amountCents: 12900, period: 'monthly', nextAt: at(2026, 11, 25), accountId: 3 }];
  const f = forecastBalance({ startBalanceCents: 2000000, now, recurring, accounts: [acct(), card], cardPayments: [{ dueAt: at(2026, 11, 30), amountCents: 100000 }],
    recurringIncome: [{ amountCents: 1500000, nextAt: at(2026, 12, 15), period: 'monthly', label: 'sueldo' }] });
  const [h30, h60, h90] = f.horizons;
  // 30 días (hasta 20-dic): -100000 pago, -800000 renta, +1500000 sueldo, Spotify (25-nov, corte 10-dic) paga el 30-dic → fuera
  assert.equal(h30.projectedCents, 2000000 - 100000 - 800000 + 1500000);
  assert.equal(h60.days, 60); assert.ok(h60.projectedCents < h90.projectedCents + 2000000);
  assert.equal(h30.minBalanceCents, 2000000 - 100000 - 800000 < 2000000 ? 2000000 - 100000 - 800000 : 0);
  assert.ok(h90.events.some((e) => e.label === 'SPOTIFY' && e.at === at(2026, 12, 30, 0)));
});
test('metas: aporte sugerido, fecha estimada; interés = anual/12 solo proyección', () => {
  assert.equal(suggestedContribution({ targetCents: 1200000, months: 12 }), 100000);
  const withRate = suggestedContribution({ targetCents: 1200000, months: 12, annualRate: 0.12 });
  assert.ok(withRate < 100000 && withRate > 85000);
  const e = estimateCompletion({ targetCents: 1000000, monthlyCents: 250000, now: at(2026, 11, 20) });
  assert.equal(e.months, 4); assert.equal(e.date, at(2027, 3, 20, 0)); assert.equal(e.interestCents, 0);
  const r = estimateCompletion({ targetCents: 1000000, currentCents: 100000, monthlyCents: 100000, annualRate: 0.12 });
  assert.ok(r.months === 9 && r.interestCents > 0);
  assert.equal(estimateCompletion({ targetCents: 100, monthlyCents: 0 }), null);
  assert.equal(estimateCompletion({ targetCents: 100, currentCents: 100, monthlyCents: 0, now: 5 }).months, 0);
  assert.equal(monthsUntil(at(2026, 11, 20), at(2027, 2, 20)), 3);
});
test('deudas: avalancha ahorra intereses vs bola de nieve; presupuesto insuficiente; solo mínimo', () => {
  const debts = [{ id: 'a', balanceCents: 1000000, aprAnnual: 0.6, minPaymentCents: 30000 }, { id: 'b', balanceCents: 200000, aprAnnual: 0.1, minPaymentCents: 10000 }, { id: 'c', balanceCents: 500000, aprAnnual: 0.3, minPaymentCents: 15000 }];
  const c = compareStrategies({ debts, monthlyBudgetCents: 150000 });
  assert.ok(c.avalanche.feasible && c.snowball.feasible);
  assert.ok(c.interestSavedByAvalancheCents >= 0);
  assert.deepEqual(c.avalanche.order, ['a', 'c', 'b']); assert.deepEqual(c.snowball.order, ['b', 'c', 'a']);
  assert.equal(c.avalanche.totalPaidCents, 1700000 + c.avalanche.totalInterestCents);
  assert.equal(simulatePayoff({ debts, monthlyBudgetCents: 10000 }).feasible, false);
  const min = minimumOnlyCost({ balanceCents: 1000000, aprAnnual: 0.36, minRate: 0.03, minFloorCents: 10000 });
  const fast = simulatePayoff({ debts: [{ id: 'x', balanceCents: 1000000, aprAnnual: 0.36, minPaymentCents: 100000 }], monthlyBudgetCents: 100000 });
  assert.ok(!min.neverPaidOff && min.totalInterestCents > fast.totalInterestCents);
  assert.equal(minimumOnlyCost({ balanceCents: 1000000, aprAnnual: 0.6, minPaymentCents: 1000 }).neverPaidOff, true);
});
test('anomalías con mediana/MAD por categoría', () => {
  resetSeq();
  const base = [30000, 32000, 28000, 31000, 29000, 33000].map((c, i) => mv({ category_id: 1, amount_cents: c, occurred_at: at(2026, 10, 1 + i * 3) }));
  const big = mv({ category_id: 1, amount_cents: 250000, occurred_at: at(2026, 11, 8) });
  const normal = mv({ category_id: 1, amount_cents: 34000, occurred_at: at(2026, 11, 9) });
  const other = mv({ category_id: 2, amount_cents: 250000, occurred_at: at(2026, 11, 9) });
  const a = detectAnomalies({ movements: [...base, big, normal, other], range: NOV });
  assert.deepEqual(a.map((x) => x.movementId), [big.id]);
  assert.equal(a[0].medianCents, 31000);
});
