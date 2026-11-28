import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import * as repo from '../../app/js/db/repo/index.js';

const OPEN = Date.UTC(2026, 0, 1);

test('setupFromOnboarding: cuentas + alias en una transacción, ids y saldos', async () => {
  const { db } = await makeTestDb();
  const res = await repo.accounts.setupFromOnboarding(db, {
    accounts: [
      { name: 'BBVA Débito', kind: 'debit', bank: 'BBVA', last4s: ['1428', '51428'], opening_balance_cents: 250000, opening_date: OPEN },
      { name: 'BBVA Azul', kind: 'credit', bank: 'BBVA', last4s: ['9876'], opening_balance_cents: -120000, opening_date: OPEN, credit_limit_cents: 5000000, statement_day: 10, payment_due_day: 30 },
      { name: 'Guardadito', kind: 'savings', opening_balance_cents: 0 },
    ],
  });
  assert.equal(res.accountIds.length, 3);
  assert.deepEqual(res.accounts.map((a) => a.name), ['BBVA Débito', 'BBVA Azul', 'Guardadito']);
  assert.equal(res.accounts[0].balance_cents, 250000);
  assert.equal(res.accounts[1].balance_cents, -120000);
  assert.equal(res.accounts[1].statement_day, 10);
  assert.equal(res.accounts[0].last4, '1428');
  // '51428' se normaliza a '1428': un solo alias por cuenta/dígitos.
  assert.deepEqual((await repo.accounts.listAliases(db, res.accountIds[0])).map((a) => a.last4), ['1428']);
  assert.deepEqual((await repo.accounts.listAliases(db, res.accountIds[1])).map((a) => a.last4), ['9876']);
  assert.deepEqual(await repo.accounts.listAliases(db, res.accountIds[2]), []);
  assert.equal((await repo.accounts.resolveAccountByLast4(db, '51428')).id, res.accountIds[0]);
  assert.equal((await repo.accounts.resolveAccountByLast4(db, '9876')).id, res.accountIds[1]);
});

test('setupFromOnboarding: todo o nada y validaciones', async () => {
  const { db } = await makeTestDb();
  const before = (await repo.accounts.listAccounts(db, { includeArchived: true })).length;
  await assert.rejects(repo.accounts.setupFromOnboarding(db, { accounts: [{ name: 'A', kind: 'debit', last4s: ['1111'] }, { name: 'B', kind: 'debit', last4s: ['1111'] }] }), RangeError);
  await assert.rejects(repo.accounts.setupFromOnboarding(db, { accounts: [{ name: 'A', kind: 'raro' }] }), RangeError);
  await assert.rejects(repo.accounts.setupFromOnboarding(db, { accounts: [{ name: 'C', kind: 'credit', opening_balance_cents: 500 }] }), RangeError);
  await assert.rejects(repo.accounts.setupFromOnboarding(db, { accounts: [{ name: 'D', kind: 'debit', statement_day: 5 }] }), RangeError);
  await assert.rejects(repo.accounts.setupFromOnboarding(db, { accounts: [{ name: 'E', kind: 'credit', statement_day: 40 }] }), RangeError);
  await assert.rejects(repo.accounts.setupFromOnboarding(db, { accounts: [] }), TypeError);
  await assert.rejects(repo.accounts.setupFromOnboarding(db, { accounts: [{ name: ' ', kind: 'cash' }] }), TypeError);
  // Falla a media transacción (CHECK de la DB): no queda nada.
  await assert.rejects(repo.accounts.setupFromOnboarding(db, { accounts: [{ name: 'OK', kind: 'debit', last4s: ['2222'] }, { name: 'F', kind: 'credit', credit_limit_cents: 10, statement_day: 3, payment_due_day: 4, opening_balance_cents: 1.5 }] }));
  assert.equal((await repo.accounts.listAccounts(db, { includeArchived: true })).length, before);
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM account_aliases'))[0].n, 0);
});

async function unmapped(t, text, { cents = 10000, at = Date.UTC(2026, 2, 5), viaSource = true, status } = {}) {
  const rawId = t.insertRaw({ text, big_text: null });
  const m = await repo.movements.insertMovement(t.db, { kind: 'expense', direction: 'out', amount_cents: cents, occurred_at: at, raw_id: viaSource ? undefined : rawId, status });
  if (viaSource) await repo.movements.addMovementSource(t.db, m.id, rawId);
  return m;
}

test('listUnmappedAccountsHints y reassignUnmapped', async () => {
  const t = await makeTestDb();
  const { db } = t;
  const a = await unmapped(t, 'Compra por $100.00 con tu tarjeta *51428 en OXXO', { cents: 10000 });
  const b = await unmapped(t, 'Cargo por $50.00 a tu cuenta *1428', { cents: 5000, at: Date.UTC(2026, 2, 9), viaSource: false });
  const c = await unmapped(t, 'Compra con tarjeta *7777', { cents: 700 });
  await unmapped(t, 'Texto sin cuenta alguna', { cents: 1 });
  await unmapped(t, 'Compra con tarjeta *1428', { cents: 99, status: 'reversed' });
  const mapped = await repo.accounts.createAccount(db, { name: 'Otra', kind: 'debit', last4: '5555' });
  const d = await repo.movements.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: 1, occurred_at: 1, account_id: mapped.id });
  assert.ok(d);

  const hints = await repo.accounts.listUnmappedAccountsHints(db);
  assert.deepEqual(hints.map((h) => [h.last4, h.count, h.total_cents]), [['1428', 2, 15000], ['7777', 1, 700]]);
  assert.deepEqual(hints[0].hints, ['1428', '51428']);
  assert.equal(hints[0].first_at, Date.UTC(2026, 2, 5));
  assert.equal(hints[0].last_at, Date.UTC(2026, 2, 9));
  assert.equal((await repo.accounts.listUnmappedAccountsHints(db, { limit: 1 })).length, 1);

  const acc = await repo.accounts.createAccount(db, { name: 'BBVA Débito', kind: 'debit', bank: 'BBVA', last4: '9999', opening_date: 0 });
  const res = await repo.accounts.reassignUnmapped(db, { last4: '51428', account_id: acc.id });
  assert.equal(res.updated, 2);
  assert.deepEqual(res.ids.sort(), [a.id, b.id].sort());
  assert.equal((await repo.movements.getMovement(db, a.id)).account_id, acc.id);
  assert.equal((await repo.movements.getMovement(db, b.id)).account_id, acc.id);
  assert.equal((await repo.movements.getMovement(db, c.id)).account_id, null);
  const hist = await repo.movements.listHistory(db, a.id);
  assert.deepEqual(hist.map((h) => [h.field, h.old_value, h.new_value, h.actor]), [['account_id', null, String(acc.id), 'user']]);
  // Alias creado para que los avisos futuros caigan solos; saldo de la cuenta ya refleja los cargos.
  assert.equal((await repo.accounts.resolveAccountByLast4(db, '1428')).id, acc.id);
  assert.equal((await repo.accounts.getAccount(db, acc.id)).balance_cents, -15000);
  assert.deepEqual((await repo.accounts.listUnmappedAccountsHints(db)).map((h) => h.last4), ['7777']);
  // Idempotente
  assert.equal((await repo.accounts.reassignUnmapped(db, { last4: '1428', account_id: acc.id })).updated, 0);
  assert.equal((await repo.accounts.listAliases(db, acc.id)).length, 1);
  await assert.rejects(repo.accounts.reassignUnmapped(db, { last4: '7777', account_id: 4242 }), /no existe/);
  await assert.rejects(repo.accounts.reassignUnmapped(db, { last4: 'abc', account_id: acc.id }), TypeError);
  // Sin alias si se pide
  await repo.accounts.reassignUnmapped(db, { last4: '7777', account_id: acc.id }, { addAlias: false });
  assert.equal(await repo.accounts.resolveAccountByLast4(db, '7777'), null);
  assert.equal((await repo.movements.getMovement(db, c.id)).account_id, acc.id);
});
