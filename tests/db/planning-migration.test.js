import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import { migrate } from '../../app/js/db/migrate.js';
import { migrations } from '../../app/js/db/migrations/index.js';
import * as mv from '../../app/js/db/repo/movements.js';

const NEW_TABLES = ['budgets', 'recurring', 'installment_plans', 'goals', 'goal_contributions', 'debts'];

async function tableNames(db) {
  return (await db.query("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name);
}

test('0002 desde cero: tablas F4 y columna notice_kind', async () => {
  const { db } = await makeTestDb();
  const names = await tableNames(db);
  for (const t of NEW_TABLES) assert.ok(names.includes(t), t);
  const m = await mv.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: 100, occurred_at: 1 });
  await db.exec("UPDATE movements SET notice_kind = 'CARGO_TARJETA' WHERE id = ?", [m.id]);
  assert.equal((await mv.getMovement(db, m.id)).notice_kind, 'CARGO_TARJETA');
});

test('0001 -> 0002 con datos existentes: conserva todo y respalda', async () => {
  const t = await makeTestDb({ migrate: false });
  await migrate(t.db, { migrations: migrations.slice(0, 1) });
  const { db } = t;
  assert.ok(!(await tableNames(db)).includes('budgets'));
  const acc = (await db.query('SELECT id FROM accounts'))[0].id;
  const a = await mv.insertMovement(db, { kind: 'expense', direction: 'out', amount_cents: 12345, account_id: acc, category_id: 1, occurred_at: 1000, merchant_norm: 'oxxo' });
  const b = await mv.insertMovement(db, { kind: 'income', direction: 'in', amount_cents: 500000, account_id: acc, income_type: 'salary', occurred_at: 2000 });
  await mv.splitMovement(db, a.id, [{ category_id: 1, amount_cents: 10000 }, { category_id: 2, amount_cents: 2345 }]);
  const before = await db.query('SELECT * FROM movements ORDER BY id');

  const res = await migrate(db);
  assert.deepEqual(res.applied, [2]);
  assert.equal(t.adapter.backups, 1);
  for (const n of NEW_TABLES) assert.ok((await tableNames(db)).includes(n), n);

  const after = await db.query('SELECT * FROM movements ORDER BY id');
  assert.equal(after.length, before.length);
  for (let i = 0; i < before.length; i++) assert.deepEqual({ ...after[i], notice_kind: undefined }, { ...before[i], notice_kind: undefined });
  assert.ok(after.every((r) => r.notice_kind === null));
  assert.equal((await db.query('SELECT COUNT(*) AS n FROM movement_splits'))[0].n, 2);
  assert.equal((await mv.getMovement(db, b.id)).amount_cents, 500000);
  const rows = await db.query('SELECT version FROM schema_migrations ORDER BY version');
  assert.deepEqual(rows.map((r) => r.version), [1, 2]);
  // Las tablas nuevas funcionan sobre la DB migrada.
  await db.exec('INSERT INTO budgets (category_id, cap_cents, created_at) VALUES (1, 100, 1)');
  assert.equal((await migrate(db)).applied.length, 0);
});

test('restricciones del esquema F4', async () => {
  const { db } = await makeTestDb();
  await assert.rejects(db.exec('INSERT INTO budgets (category_id, cap_cents, created_at) VALUES (1, 0, 1)'));
  await assert.rejects(db.exec("INSERT INTO installment_plans (account_id, total_cents, months, start_date, created_at) VALUES (1, 100, 1, 1, 1)"));
  await assert.rejects(db.exec("INSERT INTO recurring (name, kind, amount_cents, frequency, anchor_date, next_due, created_at) VALUES ('x','bill',1,'daily',1,1,1)"));
  await assert.rejects(db.exec('INSERT INTO debts (name, balance_cents, created_at) VALUES (\'d\', -1, 1)'));
});
