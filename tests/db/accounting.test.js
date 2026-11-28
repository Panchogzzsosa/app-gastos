import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import * as accounts from '../../app/js/db/repo/accounts.js';
import * as mv from '../../app/js/db/repo/movements.js';
import { monthRange } from '../../app/js/db/repo/dates.js';

const T0 = Date.UTC(2026, 10, 10, 18); // 10-nov-2026 12:00 local
const exp = (account_id, amount_cents, extra = {}) =>
  ({ kind: 'expense', direction: 'out', account_id, amount_cents, occurred_at: T0, ...extra });

async function setup() {
  const t = await makeTestDb();
  const debit = await accounts.createAccount(t.db, { name: 'BBVA débito', kind: 'debit', bank: 'BBVA', last4: '1428', opening_balance_cents: 100000, opening_date: T0 - 86400000 });
  return { ...t, debit };
}

test('saldo = apertura + Σin − Σout (solo confirmed/pending)', async () => {
  const { db, debit } = await setup();
  await mv.insertMovement(db, exp(debit.id, 30000));
  await mv.insertMovement(db, exp(debit.id, 5000, { status: 'pending' }));
  await mv.insertMovement(db, { kind: 'income', income_type: 'salary', direction: 'in', account_id: debit.id, amount_cents: 200000, occurred_at: T0, status: 'confirmed' });
  assert.equal(await accounts.accountBalance(db, debit.id), 100000 - 30000 - 5000 + 200000);
});

test('reversed y review sin confirmar: reversed no cuenta en saldo ni gasto', async () => {
  const { db, debit } = await setup();
  const m = await mv.insertMovement(db, exp(debit.id, 30000));
  await mv.updateMovement(db, m.id, { status: 'reversed' });
  assert.equal(await accounts.accountBalance(db, debit.id), 100000);
  const { start, end } = monthRange(2026, 11);
  assert.equal((await mv.periodSummary(db, { from: start, to: end })).spend_cents, 0);
});

test('movimientos anteriores a opening_date no cuentan en el saldo', async () => {
  const { db, debit } = await setup();
  await mv.insertMovement(db, exp(debit.id, 9999, { occurred_at: T0 - 5 * 86400000 }));
  assert.equal(await accounts.accountBalance(db, debit.id), 100000);
});

test('transferencia: dos patas, saldos mueven, no es gasto ni ingreso', async () => {
  const { db, debit } = await setup();
  const cash = (await accounts.listAccounts(db)).find((a) => a.kind === 'cash');
  const tr = await mv.createTransfer(db, { from_account_id: debit.id, to_account_id: cash.id, amount_cents: 50000, occurred_at: T0 });
  assert.equal(tr.out.transfer_group_id, tr.in.transfer_group_id);
  assert.equal(tr.out.direction, 'out');
  assert.equal(tr.in.direction, 'in');
  assert.equal(tr.out.kind, 'transfer');
  assert.equal(await accounts.accountBalance(db, debit.id), 50000);
  assert.equal(await accounts.accountBalance(db, cash.id), 50000);
  const { start, end } = monthRange(2026, 11);
  const s = await mv.periodSummary(db, { from: start, to: end });
  assert.deepEqual([s.spend_cents, s.income_cents, s.saved_cents], [0, 0, 0]);
  assert.equal((await mv.listTransferLegs(db, tr.transfer_group_id)).length, 2);
});

test('transferencia marcada como ahorro suma a ahorrado (pata in) y no a gasto', async () => {
  const { db, debit } = await setup();
  const sav = await accounts.createAccount(db, { name: 'Ahorro', kind: 'savings', manual_balance: 1 });
  await mv.createTransfer(db, { from_account_id: debit.id, to_account_id: sav.id, amount_cents: 40000, occurred_at: T0, is_saving: true });
  const { start, end } = monthRange(2026, 11);
  const s = await mv.periodSummary(db, { from: start, to: end });
  assert.equal(s.saved_cents, 40000);
  assert.equal(s.spend_cents, 0);
});

test('pagar la tarjeta reduce deuda, no cambia el gasto del mes', async () => {
  const { db, debit } = await setup();
  const card = await accounts.createAccount(db, { name: 'TDC', kind: 'credit', last4: '9911', opening_balance_cents: 0, opening_date: T0 - 86400000 });
  await mv.insertMovement(db, exp(card.id, 80000));
  const { start, end } = monthRange(2026, 11);
  const before = await mv.periodSummary(db, { from: start, to: end });
  assert.equal(await accounts.accountBalance(db, card.id), -80000);
  const pay = await mv.createTransfer(db, { from_account_id: debit.id, to_account_id: card.id, amount_cents: 50000, occurred_at: T0 });
  assert.equal(pay.in.kind, 'card_payment');
  assert.equal(await accounts.accountBalance(db, card.id), -30000);
  const after = await mv.periodSummary(db, { from: start, to: end });
  assert.equal(after.spend_cents, before.spend_cents);
  assert.equal(after.spend_cents, 80000);
});

test('ingreso sin etiquetar queda unclassified/review y no cuenta como ingreso', async () => {
  const { db, debit } = await setup();
  const m = await mv.insertMovement(db, { kind: 'income', direction: 'in', account_id: debit.id, amount_cents: 70000, occurred_at: T0 });
  assert.equal(m.income_type, 'unclassified');
  assert.equal(m.status, 'review');
  await mv.insertMovement(db, { kind: 'income', income_type: 'salary', direction: 'in', account_id: debit.id, amount_cents: 1000000, occurred_at: T0 });
  await mv.insertMovement(db, { kind: 'income', income_type: 'loan', direction: 'in', account_id: debit.id, amount_cents: 500000, occurred_at: T0 });
  const { start, end } = monthRange(2026, 11);
  // review no entra al saldo ni al ingreso
  const s = await mv.periodSummary(db, { from: start, to: end });
  assert.equal(s.income_cents, 1000000);
  assert.equal(s.unclassified_income_cents, 0);
  // al pasar a confirmed sigue siendo unclassified: visible, pero fuera de ingresos
  await mv.updateMovement(db, m.id, { status: 'confirmed' });
  const s2 = await mv.periodSummary(db, { from: start, to: end });
  assert.equal(s2.income_cents, 1000000);
  assert.equal(s2.unclassified_income_cents, 70000);
});

test('refund resta del gasto; is_saving queda fuera', async () => {
  const { db, debit } = await setup();
  await mv.insertMovement(db, exp(debit.id, 100000));
  await mv.insertMovement(db, { kind: 'refund', direction: 'in', account_id: debit.id, amount_cents: 25000, occurred_at: T0 });
  await mv.insertMovement(db, exp(debit.id, 60000, { is_saving: 1 }));
  const { start, end } = monthRange(2026, 11);
  const s = await mv.periodSummary(db, { from: start, to: end });
  assert.equal(s.spend_cents, 75000);
});

test('alias de cuenta y resolución por last4', async () => {
  const { db, debit } = await setup();
  await accounts.addAlias(db, debit.id, { bank: 'BBVA', last4: '51428', label: 'Apple Pay' });
  assert.equal((await accounts.resolveAccountByLast4(db, '1428')).id, debit.id);
  assert.equal((await accounts.resolveAccountByLast4(db, '51428')).id, debit.id);
  assert.equal((await accounts.resolveAccountByLast4(db, '0000012428')), null);
  assert.equal((await accounts.resolveAccountByLast4(db, '99991428')).id, debit.id, 'más de 4 dígitos: usa los últimos 4');
  assert.equal(await accounts.resolveAccountByLast4(db, '7777'), null);
  assert.equal(await accounts.resolveAccountByLast4(db, null), null);
});
