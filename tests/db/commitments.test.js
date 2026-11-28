import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import * as repo from '../../app/js/db/repo/index.js';
import { cardSummary } from '../../app/js/ledger/cards.js';
import { computeHomeSummary } from '../../app/js/ledger/summary.js';
import { localMidnight, localParts } from '../../app/js/ledger/time.js';

const D = (y, m, d) => localMidnight(y, m, d);
const ymd = (ms) => { const p = localParts(ms); return [p.y, p.m, p.d]; };
const rec = (over = {}) => ({ name: 'Netflix', kind: 'subscription', amount_cents: 19900, frequency: 'monthly', anchor_date: D(2026, 1, 31), ...over });

test('commitments: recurrentes en el rango, solo activos y no ingresos, fin de mes', async () => {
  const { db } = await makeTestDb();
  const now = D(2026, 2, 1);
  await repo.recurring.createRecurring(db, rec(), { now });
  await repo.recurring.createRecurring(db, rec({ name: 'Renta', amount_cents: 800000, anchor_date: D(2026, 2, 1), frequency: 'monthly' }), { now });
  await repo.recurring.createRecurring(db, rec({ name: 'Sueldo', kind: 'income', anchor_date: D(2026, 2, 15) }), { now });
  const off = await repo.recurring.createRecurring(db, rec({ name: 'Apagada', anchor_date: D(2026, 2, 3) }), { now });
  await repo.recurring.setRecurringActive(db, off.id, false);
  await repo.recurring.createRecurring(db, rec({ name: 'Semanal', frequency: 'weekly', amount_cents: 5000, anchor_date: D(2026, 2, 2) }), { now });

  const list = await repo.commitments.buildCommitments(db, { from: D(2026, 2, 1), to: D(2026, 4, 1), now });
  const names = (n) => list.filter((c) => c.label === n).map((c) => ymd(c.dueAt));
  assert.deepEqual(names('Netflix'), [[2026, 2, 28], [2026, 3, 31]]);
  assert.deepEqual(names('Renta'), [[2026, 2, 1], [2026, 3, 1]]);
  assert.equal(names('Sueldo').length, 0);
  assert.equal(names('Apagada').length, 0);
  assert.equal(names('Semanal').length, 9);
  for (const c of list) {
    assert.deepEqual(Object.keys(c).filter((k) => ['kind', 'dueAt', 'amount_cents', 'countsAgainstBudget', 'label', 'sourceId'].includes(k)).length, 6);
    assert.equal(c.kind, 'recurring');
    assert.equal(c.countsAgainstBudget, true);
  }
  assert.deepEqual(list.map((c) => c.dueAt), [...list.map((c) => c.dueAt)].sort((a, b) => a - b));
});

test('commitments: no incluye lo anterior a hoy y respeta from/to', async () => {
  const { db } = await makeTestDb();
  await repo.recurring.createRecurring(db, rec({ anchor_date: D(2026, 1, 10) }), { now: D(2026, 1, 1) });
  const now = D(2026, 3, 11);
  const list = await repo.commitments.buildCommitments(db, { from: D(2026, 1, 1), to: D(2026, 5, 1), now });
  assert.deepEqual(list.map((c) => ymd(c.dueAt)), [[2026, 4, 10]].map((x) => x), 'solo futuro; el 10-mar ya pasó');
  assert.deepEqual((await repo.commitments.buildCommitments(db, { from: D(2026, 4, 11), to: D(2026, 5, 1), now })).length, 0);
  await assert.rejects(repo.commitments.buildCommitments(db, { from: 5, to: 5, now }), RangeError);
});

async function cardWorld(db) {
  const card = await repo.accounts.createAccount(db, {
    name: 'BBVA Azul', kind: 'credit', opening_balance_cents: 0, opening_date: D(2026, 1, 1), statement_day: 10, payment_due_day: 30, credit_limit_cents: 5000000, last4: '9999',
  });
  const debit = await repo.accounts.createAccount(db, { name: 'Débito', kind: 'debit', opening_balance_cents: 1000000, opening_date: D(2026, 1, 1) });
  return { card, debit };
}
const charge = (db, account_id, cents, at, extra = {}) =>
  repo.movements.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: cents, account_id, occurred_at: at, ...extra });

test('commitments: pago de tarjeta igual a cardSummary sobre el historial completo, sin contar contra presupuesto', async () => {
  const { db } = await makeTestDb();
  const { card, debit } = await cardWorld(db);
  const now = D(2026, 3, 15);
  await charge(db, card.id, 300000, D(2026, 1, 20)); // estado de feb
  await charge(db, card.id, 500000, D(2026, 2, 20)); // estado de mar (corte 10-mar)
  await charge(db, card.id, 90000, D(2026, 3, 12)); // después del corte: no entra al estado
  await repo.movements.createTransfer(db, { from_account_id: debit.id, to_account_id: card.id, amount_cents: 200000, occurred_at: D(2026, 3, 12) });
  await repo.movements.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: 777, account_id: card.id, occurred_at: D(2026, 3, 13), status: 'reversed' });
  const { start, end } = { start: D(2026, 3, 1), end: D(2026, 4, 1) };

  const all = await repo.movements.listMovements(db, { accountId: card.id, limit: 500 });
  const expected = cardSummary({ account: await repo.accounts.getAccount(db, card.id), movements: all, now });
  const list = await repo.commitments.buildCommitments(db, { from: start, to: end, now });
  const pays = list.filter((c) => c.kind === 'card_payment');
  assert.equal(pays.length, 1);
  assert.equal(pays[0].amount_cents, expected.cycle.noInterestPaymentCents);
  assert.equal(pays[0].dueAt, expected.cycle.dueDate);
  assert.equal(pays[0].countsAgainstBudget, false);
  assert.equal(pays[0].sourceId, card.id);
  assert.match(pays[0].label, /BBVA Azul/);
  assert.deepEqual(ymd(pays[0].dueAt), [2026, 3, 30]);
  assert.ok(pays[0].amount_cents > 0 && pays[0].amount_cents < 800000, 'estado de 8 000 menos 2 000 pagados');
  assert.equal(pays[0].amount_cents, 600000);

  // Y el resumen del Inicio no los descuenta del presupuesto.
  const s = computeHomeSummary({ range: { start, end }, now, capCents: 2000000, movements: all, commitments: list });
  assert.equal(s.comprometidoProximoCents, 0);
  assert.equal(s.pagosProximosCents, 600000);
});

test('commitments: MSI mensual aporta mensualidades futuras; total_now no', async () => {
  const { db } = await makeTestDb();
  const { card } = await cardWorld(db);
  const now = D(2026, 3, 15);
  const buy1 = await charge(db, card.id, 1200000, D(2026, 3, 1), { merchant_norm: 'liverpool' });
  const buy2 = await charge(db, card.id, 600000, D(2026, 3, 2), { merchant_norm: 'amazon' });
  const monthly = await repo.installmentPlans.createPlanForMovement(db, buy1.id, { months: 12, mode: 'monthly' });
  await repo.installmentPlans.createPlanForMovement(db, buy2.id, { months: 6, mode: 'total_now' });

  const list = await repo.commitments.buildCommitments(db, { from: D(2026, 3, 15), to: D(2026, 7, 1), now });
  const msi = list.filter((c) => c.kind === 'installment');
  assert.equal(msi.length, 3, 'cortes 10-abr, 10-may, 10-jun');
  assert.deepEqual(msi.map((c) => ymd(c.dueAt)), [[2026, 4, 10], [2026, 5, 10], [2026, 6, 10]]);
  assert.ok(msi.every((c) => c.amount_cents === 100000 && c.countsAgainstBudget && c.sourceId === monthly.id && c.label === 'liverpool'));
  assert.equal(list.filter((c) => c.label === 'amazon').length, 0);
});

test('commitments: tarjeta sin corte/fecha de pago no genera pagos', async () => {
  const { db } = await makeTestDb();
  const card = await repo.accounts.createAccount(db, { name: 'Sin ciclo', kind: 'credit', opening_balance_cents: -100000, opening_date: 0 });
  assert.ok(card);
  const list = await repo.commitments.buildCommitments(db, { from: D(2026, 3, 1), to: D(2026, 4, 1), now: D(2026, 3, 15) });
  assert.deepEqual(list, []);
});

test('commitments: muchos movimientos de tarjeta posteriores al corte (paginación interna)', async () => {
  const { db } = await makeTestDb();
  const { card } = await cardWorld(db);
  const now = D(2026, 3, 15);
  await charge(db, card.id, 100000, D(2026, 2, 5));
  const stmts = [];
  for (let i = 0; i < 2500; i++) {
    stmts.push({
      sql: `INSERT INTO movements (kind, status, account_id, direction, amount_cents, occurred_at, captured_at, source, created_at, updated_at)
            VALUES ('expense','confirmed',?, 'out', 1, ?, 0, 'manual', 0, 0)`,
      params: [card.id, D(2026, 3, 11) + i],
    });
  }
  await db.transaction(stmts);
  const list = await repo.commitments.buildCommitments(db, { from: D(2026, 3, 1), to: D(2026, 4, 1), now });
  assert.equal(list.find((c) => c.kind === 'card_payment').amount_cents, 100000, 'los cargos posteriores al corte no cuentan');
});
