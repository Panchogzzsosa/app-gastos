import test from 'node:test';
import assert from 'node:assert/strict';
import { applyInstallmentModes, cardSummary, cutDates, dueDateAfterCut, dueDateForCharge, installmentSchedule, installmentStatus } from '../../app/js/ledger/cards.js';
import { computeHomeSummary } from '../../app/js/ledger/summary.js';
import { acct, at, mv, NOV, resetSeq } from './helpers/factory.js';

const card = acct({ id: 3, kind: 'credit', credit_limit_cents: 5000000, statement_day: 10, payment_due_day: 30, opening_date: 0 });

test('corte vigente y próximo; día 31 en febrero; fecha límite posterior al corte', () => {
  const d = cutDates(10, at(2026, 11, 20));
  assert.equal(d.lastCut, at(2026, 11, 10, 0)); assert.equal(d.nextCut, at(2026, 12, 10, 0)); assert.equal(d.prevCut, at(2026, 10, 10, 0));
  assert.equal(cutDates(10, at(2026, 11, 10, 15)).lastCut, at(2026, 11, 10, 0)); // el día del corte ya cortó
  assert.equal(cutDates(10, at(2026, 11, 9)).lastCut, at(2026, 10, 10, 0));
  assert.equal(cutDates(31, at(2026, 3, 5)).lastCut, at(2026, 2, 28, 0));
  assert.equal(dueDateAfterCut(at(2026, 11, 10, 0), 30), at(2026, 11, 30, 0));
  assert.equal(dueDateAfterCut(at(2026, 11, 25, 0), 15), at(2026, 12, 15, 0));
  assert.equal(dueDateForCharge(card, at(2026, 11, 11)), at(2026, 12, 30, 0));
});
test('saldo al corte, pago sin intereses (menos pagos posteriores), mínimo y crédito disponible', () => {
  resetSeq();
  const movs = [
    mv({ account_id: 3, amount_cents: 100000, occurred_at: at(2026, 10, 20) }),
    mv({ account_id: 3, amount_cents: 50000, occurred_at: at(2026, 11, 10, 23, 59) }), // entra al corte
    mv({ account_id: 3, amount_cents: 30000, occurred_at: at(2026, 11, 12) }),         // posterior
    mv({ kind: 'card_payment', account_id: 3, direction: 'in', amount_cents: 40000, occurred_at: at(2026, 11, 15) }),
  ];
  const s = cardSummary({ account: card, movements: movs, now: at(2026, 11, 20) });
  assert.equal(s.cycle.statementCents, 150000);
  assert.equal(s.cycle.noInterestPaymentCents, 110000);
  assert.equal(s.cycle.minPaymentCents, 7500);
  assert.equal(s.debtCents, 140000);
  assert.equal(s.availableCreditCents, 5000000 - 140000);
  assert.equal(s.cycle.dueDate, at(2026, 11, 30, 0)); assert.equal(s.cycle.daysToDue, 10);
  const paid = cardSummary({ account: card, movements: [...movs, mv({ kind: 'card_payment', account_id: 3, direction: 'in', amount_cents: 110000, occurred_at: at(2026, 11, 18) })], now: at(2026, 11, 20) });
  assert.equal(paid.cycle.noInterestPaymentCents, 0); assert.equal(paid.cycle.minPaymentCents, 0);
  const min = cardSummary({ account: card, movements: movs, now: at(2026, 11, 20), minRate: 0.02, minFloorCents: 20000 });
  assert.equal(min.cycle.minPaymentCents, 20000);
});
test('MSI: Σ mensualidades = total, estado y no doble conteo con pago sin intereses y límite', () => {
  resetSeq();
  const compra = mv({ id: 900, account_id: 3, amount_cents: 100000, occurred_at: at(2026, 11, 5), merchant_norm: 'LIVERPOOL', category_id: 7 });
  const plan = { id: 1, account_id: 3, total_cents: 100000, months: 3, start_date: compra.occurred_at, mode: 'total_now', merchant: 'LIVERPOOL', movement_id: 900 };
  const sch = installmentSchedule({ ...plan, total_cents: 100001 }, card);
  assert.equal(sch.reduce((a, i) => a + i.amountCents, 0), 100001);
  assert.equal(sch[0].cutDate, at(2026, 11, 10, 0));
  const st = installmentStatus(plan, card, at(2026, 11, 20));
  assert.equal(st.billedCount, 1); assert.equal(st.pendingCount, 2);
  const s = cardSummary({ account: card, movements: [compra], plans: [plan], now: at(2026, 11, 20) });
  assert.equal(s.debtCents, 100000);
  assert.equal(s.availableCreditCents, 4900000);       // el plan completo ya compromete el límite
  assert.equal(s.cycle.statementCents, 33334);         // solo la 1ª mensualidad se factura
  assert.equal(s.msi.pendingCents, 66666);
  assert.equal(s.limitCommittedCents, 100000);
});
test('MSI modo total_now: el gasto es la compra completa; modo monthly: mensualidad por mes sin doble conteo', () => {
  resetSeq();
  const compra = mv({ id: 900, account_id: 3, amount_cents: 90000, occurred_at: at(2026, 11, 5), category_id: 7 });
  const now = at(2026, 11, 20);
  const mk = (mode) => ({ id: 1, account_id: 3, total_cents: 90000, months: 3, start_date: compra.occurred_at, mode, movement_id: 900 });
  const tn = applyInstallmentModes([compra], [mk('total_now')], [card], now);
  assert.equal(computeHomeSummary({ range: NOV, now, capCents: 1, movements: [compra], spendMovements: tn.spendMovements }).gastadoCents, 90000);
  assert.equal(tn.upcoming.length, 0);
  const mo = applyInstallmentModes([compra], [mk('monthly')], [card], now);
  const s = computeHomeSummary({ range: NOV, now, capCents: 1, movements: [compra], spendMovements: mo.spendMovements, commitments: mo.upcoming.filter((u) => u.dueAt < NOV.end) });
  assert.equal(s.gastadoCents, 30000);                   // solo la 1ª mensualidad (corte 10-nov)
  assert.equal(mo.upcoming.length, 2);
  assert.equal(mo.upcoming.reduce((a, u) => a + u.amount_cents, 0), 60000);
  assert.equal(s.comprometidoProximoCents, 0);           // las siguientes caen en dic/ene
});
