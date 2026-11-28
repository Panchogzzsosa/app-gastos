import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import { migrate, MigrationError } from '../../app/js/db/migrate.js';
import { migrations } from '../../app/js/db/migrations/index.js';

test('migrar dos veces es idempotente', async () => {
  const t = await makeTestDb({ migrate: false });
  const first = await migrate(t.db);
  assert.deepEqual(first.applied, migrations.map((m) => m.version));
  const second = await migrate(t.db);
  assert.deepEqual(second.applied, []);
  const [{ n }] = await t.db.query('SELECT COUNT(*) AS n FROM schema_migrations');
  assert.equal(n, migrations.length);
  const [{ c }] = await t.db.query('SELECT COUNT(*) AS c FROM categories');
  assert.equal(c, 17, 'la semilla no se duplica');
});

test('semillas: categorías, ajustes y cuenta Efectivo', async () => {
  const { db } = await makeTestDb();
  const cats = await db.query('SELECT name, kind, system FROM categories ORDER BY sort');
  for (const n of ['Comida', 'Restaurantes', 'Súper', 'Gasolina', 'Ropa', 'Hogar/Renta']) {
    assert.ok(cats.some((c) => c.name === n && c.kind === 'expense'), n);
  }
  const sys = cats.filter((c) => c.system === 1).map((c) => c.name).sort();
  assert.deepEqual(sys, ['Ahorro', 'Intereses y comisiones']);
  assert.deepEqual(cats.filter((c) => c.kind === 'income').map((c) => c.name), ['Sueldo', 'Reembolso', 'Otros']);
  const settings = Object.fromEntries((await db.query('SELECT key, value FROM settings')).map((r) => [r.key, r.value]));
  assert.deepEqual(settings, { monthly_cap_cents: '2000000', savings_goal_cents: '1000000', expected_income_cents: '3000000' });
  const accounts = await db.query('SELECT name, kind FROM accounts');
  assert.deepEqual(accounts, [{ name: 'Efectivo', kind: 'cash' }]);
});

test('rechaza una DB con versión mayor a la conocida', async () => {
  const t = await makeTestDb();
  await t.db.exec("INSERT INTO schema_migrations (version, name, applied_at) VALUES (999, 'futuro', 1)");
  await assert.rejects(migrate(t.db), (e) => e instanceof MigrationError && e.code === 'db_newer_than_app' && /999/.test(e.message));
});

test('respalda antes de migrar una DB existente, no en una nueva', async () => {
  const t = await makeTestDb({ migrate: false });
  await migrate(t.db);
  assert.equal(t.adapter.backups, 0);
  const extra = { version: migrations.length + 1, name: 'extra', up: () => ['CREATE TABLE extra (id INTEGER PRIMARY KEY)'] };
  const res = await migrate(t.db, { migrations: [...migrations, extra] });
  assert.deepEqual(res.applied, [migrations.length + 1]);
  assert.equal(t.adapter.backups, 1);
});

test('una migración que falla no deja nada a medias', async () => {
  const t = await makeTestDb();
  const bad = { version: migrations.length + 1, name: 'mala', up: () => ['CREATE TABLE ok_antes (id INTEGER)', 'CREATE TABLE ok_antes (id INTEGER)'] };
  await assert.rejects(migrate(t.db, { migrations: [...migrations, bad] }));
  const tables = await t.db.query("SELECT name FROM sqlite_master WHERE name = 'ok_antes'");
  assert.equal(tables.length, 0);
  const [{ n }] = await t.db.query('SELECT COUNT(*) AS n FROM schema_migrations');
  assert.equal(n, migrations.length);
});

test('lista de migraciones desordenada se rechaza', async () => {
  const t = await makeTestDb({ migrate: false });
  const m = (version) => ({ version, name: `m${version}`, up: () => [] });
  await assert.rejects(migrate(t.db, { migrations: [m(2), m(1)] }), (e) => e.code === 'bad_migration_list');
});
