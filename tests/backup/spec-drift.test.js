// Si una migración nueva cambia el esquema, el respaldo debe actualizarse: este test lo detecta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import { TABLES, RAW_COLUMNS, SCHEMA_MIGRATIONS_COLS } from '../../app/js/backup/spec.js';
import { APP_SCHEMA_VERSION } from '../../app/js/backup/export.js';

test('spec.js coincide columna por columna con la base real', async () => {
  const { raw } = await makeTestDb();
  const cols = (t) => raw.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).sort();
  for (const [name, spec] of Object.entries(TABLES)) assert.deepEqual(Object.keys(spec.cols).sort(), cols(name), `tabla ${name}`);
  assert.deepEqual(Object.keys(RAW_COLUMNS).sort(), cols('raw_notifications'));
  assert.deepEqual(Object.keys(SCHEMA_MIGRATIONS_COLS).sort(), cols('schema_migrations'));
});

test('toda tabla de usuario de la base está cubierta por el respaldo', async () => {
  const { raw } = await makeTestDb();
  const real = raw.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
  const covered = new Set([...Object.keys(TABLES), 'raw_notifications', 'schema_migrations', 'meta', 'listener_events']);
  assert.deepEqual(real.filter((n) => !covered.has(n)), [], 'tablas nuevas sin cobertura en backup/spec.js');
});

test('since de cada tabla/columna no excede la versión de esquema de la app', () => {
  for (const t of Object.values(TABLES)) {
    assert.ok(t.since <= APP_SCHEMA_VERSION);
    for (const c of Object.values(t.cols)) assert.ok((c.since || 1) <= APP_SCHEMA_VERSION);
  }
});
