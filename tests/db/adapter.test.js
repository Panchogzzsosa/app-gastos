import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import { DbError, createDb, setBridge, db as globalDb } from '../../app/js/db/bridge.js';

const code = (p) => assert.rejects(p, (e) => e instanceof DbError);

test('el adaptador rechaza multi-sentencia, ATTACH, PRAGMA y compañía', async () => {
  const { db } = await makeTestDb();
  const forbidden = [
    () => db.exec('DELETE FROM movements; DROP TABLE movements'),
    () => db.query('SELECT 1; SELECT 2'),
    () => db.exec("ATTACH DATABASE ':memory:' AS x"),
    () => db.exec('DETACH DATABASE x'),
    () => db.exec('PRAGMA foreign_keys = OFF'),
    () => db.query('PRAGMA table_info(movements)'),
    () => db.query("SELECT load_extension('x')"),
    () => db.exec("VACUUM INTO '/tmp/x.db'"),
    () => db.exec('BEGIN'),
    () => db.transaction([{ sql: 'INSERT INTO settings (key, value) VALUES (?, ?)', params: ['a', 'b'] }, { sql: 'PRAGMA x', params: [] }]),
  ];
  for (const f of forbidden) {
    const e = await f().then(() => null, (x) => x);
    assert.ok(e instanceof DbError, String(f));
    assert.equal(e.code, 'forbidden', `${f} -> ${e.code}`);
  }
  // la transacción rechazada no dejó la primera sentencia aplicada
  assert.equal((await db.query("SELECT * FROM settings WHERE key = 'a'")).length, 0);
});

test('un ; dentro de un literal sí es válido', async () => {
  const { db } = await makeTestDb();
  const rows = await db.query("SELECT 'a;b' AS v");
  assert.equal(rows[0].v, 'a;b');
});

test('query solo acepta SELECT/WITH', async () => {
  const { db } = await makeTestDb();
  await code(db.query('DELETE FROM settings'));
  const rows = await db.query('WITH x AS (SELECT 1 AS n) SELECT n FROM x');
  assert.equal(rows[0].n, 1);
});

test('raw_notifications: UPDATE/DELETE prohibidos salvo processed_at/process_status', async () => {
  const t = await makeTestDb();
  const id = t.insertRaw({ text: 'Compra por $50.00' });
  for (const sql of [
    'UPDATE raw_notifications SET text = ? WHERE id = ?',
    'DELETE FROM raw_notifications WHERE id = ?',
    'DROP TABLE raw_notifications',
    'ALTER TABLE raw_notifications ADD COLUMN x TEXT',
    'DELETE FROM listener_events',
    'DROP TRIGGER raw_notifications_append_only',
  ]) {
    const e = await t.db.exec(sql, sql.includes('?') ? ['x', id].slice(0, sql.split('?').length - 1) : []).then(() => null, (x) => x);
    assert.equal(e?.code, 'forbidden', sql);
  }
  const ok = await t.db.exec('UPDATE raw_notifications SET processed_at = ?, process_status = ? WHERE id = ?', [123, 'parsed', id]);
  assert.equal(ok.changes, 1);
  // DELETE sobre movements con subconsulta a raw_notifications no es falso positivo
  await t.db.exec('DELETE FROM movements WHERE raw_id IN (SELECT id FROM raw_notifications)');
});

test('trigger append-only: ni el SQL crudo cambia el contenido; borrar solo lo procesado', async () => {
  const t = await makeTestDb();
  const id = t.insertRaw();
  assert.throws(() => t.raw.prepare('UPDATE raw_notifications SET text = ? WHERE id = ?').run('otro', id), /append-only/);
  assert.throws(() => t.raw.prepare('DELETE FROM raw_notifications WHERE id = ?').run(id), /procesadas/);
  t.raw.prepare('UPDATE raw_notifications SET processed_at = 1, process_status = ? WHERE id = ?').run('parsed', id);
  t.raw.prepare('DELETE FROM raw_notifications WHERE id = ?').run(id);
});

test('violaciones de restricción llegan como DbError constraint', async () => {
  const { db } = await makeTestDb();
  const e = await db.exec("INSERT INTO accounts (name, kind, opening_date, created_at) VALUES ('x', 'nope', 0, 0)").then(() => null, (x) => x);
  assert.equal(e.code, 'constraint');
});

test('parámetros tipados: enteros quedan INTEGER, decimales REAL, booleanos 0/1, null NULL', async () => {
  const { db } = await makeTestDb();
  const [r] = await db.query('SELECT typeof(?) a, typeof(?) b, typeof(?) c, typeof(?) d, typeof(?) e', [5, 5.5, '5', true, null]);
  assert.deepEqual(r, { a: 'integer', b: 'real', c: 'text', d: 'integer', e: 'null' });
  await assert.rejects(db.query('SELECT ?', [{}]), TypeError);
  await assert.rejects(db.query('SELECT ?', [NaN]), TypeError);
});

test('setBridge inyecta el adaptador usado por el db global', async () => {
  const t = await makeTestDb();
  setBridge(t.adapter);
  try {
    assert.equal((await globalDb.query('SELECT 1 AS n'))[0].n, 1);
  } finally {
    setBridge(null);
  }
  await assert.rejects(globalDb.query('SELECT 1'), (e) => e instanceof DbError && e.code === 'io');
});

test('JSON inválido o error ok:false del puente se traducen a DbError', async () => {
  const bad = createDb({ query: () => 'no json', exec: () => '{"ok":false,"error":"io","message":"disco"}' });
  await assert.rejects(bad.query('SELECT 1'), (e) => e.code === 'io');
  await assert.rejects(bad.exec('X'), (e) => e.code === 'io' && e.message === 'disco');
});
