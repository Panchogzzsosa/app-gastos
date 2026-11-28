import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from '../helpers/testdb.js';
import { exportAll, APP_SCHEMA_VERSION } from '../../app/js/backup/export.js';
import { importAll, previewBackup } from '../../app/js/backup/import.js';
import { createEncryptedBackup, restoreEncryptedBackup, openEncryptedBackup } from '../../app/js/backup/service.js';
import { MIN_ITERATIONS } from '../../app/js/backup/crypto.js';
import { BackupError } from '../../app/js/backup/errors.js';
import { seededDb, dump, ledgerNumbers, T0 } from './helpers.js';

const PW = 'frase de prueba larga 123';
const clone = (o) => JSON.parse(JSON.stringify(o));
const code = (c) => (e) => e instanceof BackupError && e.code === c;

test('exportAll cubre todas las tablas y no marca problemas de integridad', async () => {
  const { db } = await seededDb();
  const data = await exportAll(db, { now: () => T0 });
  assert.equal(data.format, 'gastos-backup');
  assert.equal(data.schema_version, APP_SCHEMA_VERSION);
  for (const t of ['accounts', 'account_aliases', 'categories', 'movements', 'movement_splits', 'movement_sources', 'movement_history', 'tags',
    'movement_tags', 'rules', 'review_items', 'settings', 'budgets', 'recurring', 'installment_plans', 'goals', 'goal_contributions', 'debts', 'schema_migrations']) {
    assert.ok(Array.isArray(data.tables[t]), t);
  }
  assert.equal(data.tables.raw_notifications, undefined, 'avisos crudos desactivados por omisión');
  assert.equal(data.includes_raw_notifications, false);
  assert.deepEqual(data.integrity_problems, []);
  assert.equal(data.tables.movements.length, 7);
});

test('ida y vuelta completa: exportar -> cifrar -> descifrar -> importar en otra base vacía da los mismos saldos y totales', async () => {
  const a = await seededDb();
  const before = { dump: await dump(a.db), nums: await ledgerNumbers(a.db) };
  const { bytes, counts, integrityProblems } = await createEncryptedBackup(a.db, PW, { iterations: MIN_ITERATIONS });
  assert.deepEqual(integrityProblems, []);
  assert.equal(counts.movements, 7);

  const b = await makeTestDb(); // vacía (solo semilla de la migración)
  const res = await restoreEncryptedBackup(b.db, bytes, PW);
  assert.equal(res.ok, true);
  assert.equal(b.adapter.backups, 1, 'respaldo previo automático');
  assert.deepEqual(await ledgerNumbers(b.db), before.nums);
  const after = await dump(b.db);
  // schema_migrations no se toca; el resto idéntico fila por fila.
  assert.deepEqual(after, before.dump);
});

test('restaurar sobre una base con otros datos los reemplaza por completo', async () => {
  const a = await seededDb();
  const { bytes } = await createEncryptedBackup(a.db, PW, { iterations: MIN_ITERATIONS });
  const b = await seededDb();
  await b.db.exec("INSERT INTO movements (kind,status,account_id,direction,amount_cents,occurred_at,captured_at,source,created_at,updated_at) VALUES ('expense','confirmed',2,'out',1,1,1,'manual',1,1)");
  await b.db.exec('DELETE FROM movement_tags');
  await restoreEncryptedBackup(b.db, bytes, PW);
  assert.deepEqual(await dump(b.db), await dump(a.db));
});

test('exportación con avisos crudos: opcional, informativa, y no se reinserta', async () => {
  const a = await seededDb();
  const rawId = a.insertRaw({ text: 'Compra por $12.00', title: 'BBVA' });
  const data = await exportAll(a.db, { includeRaw: true });
  assert.equal(data.includes_raw_notifications, true);
  assert.equal(data.tables.raw_notifications.length, 1);
  assert.equal(data.tables.raw_notifications[0].id, rawId);
  const b = await makeTestDb();
  const res = await importAll(b.db, clone(data));
  assert.equal(res.rawSkipped, 1);
  assert.equal((await b.db.query('SELECT COUNT(*) AS n FROM raw_notifications'))[0].n, 0);
});

test('vínculos a avisos: se conservan solo si el aviso (id + huella) existe en este teléfono', async () => {
  const a = await seededDb();
  const rawId = a.insertRaw({ text: 'Compra A' });
  await a.db.exec('UPDATE movements SET raw_id = ? WHERE id = 7', [rawId]);
  await a.db.exec('INSERT INTO movement_sources (movement_id, raw_id) VALUES (7, ?)', [rawId]);
  const data = await exportAll(a.db);
  assert.deepEqual(data.raw_links.map((l) => l.id), [rawId]);

  const same = await importAll(a.db, clone(data), { preBackup: false });
  assert.equal(same.rawLinksDropped, 0);
  assert.equal((await a.db.query('SELECT raw_id FROM movements WHERE id = 7'))[0].raw_id, rawId);

  const other = await makeTestDb();
  other.insertRaw({ text: 'Aviso totalmente distinto' }); // mismo id, otra huella
  const res = await importAll(other.db, clone(data), { preBackup: false });
  assert.equal(res.rawLinksDropped, 2);
  assert.equal((await other.db.query('SELECT raw_id FROM movements WHERE id = 7'))[0].raw_id, null);
  assert.equal((await other.db.query('SELECT COUNT(*) AS n FROM movement_sources'))[0].n, 0);
});

test('avisos recibidos después del respaldo y sin movimiento se reabren para reprocesarlos', async () => {
  const a = await seededDb();
  const data = await exportAll(a.db, { now: () => 1000 });
  const late = a.insertRaw({ text: 'Compra tardía', received_at: 5000 });
  a.raw.prepare("UPDATE raw_notifications SET processed_at = 6000, process_status = 'parsed' WHERE id = ?").run(late);
  const res = await importAll(a.db, clone(data), { preBackup: false });
  assert.equal(res.reopenedRaw, 1);
  const row = (await a.db.query('SELECT processed_at, process_status FROM raw_notifications WHERE id = ?', [late]))[0];
  assert.deepEqual(row, { processed_at: null, process_status: null });
});

test('preview: cuenta movimientos y cuentas, y valida', async () => {
  const a = await seededDb();
  const { bytes } = await createEncryptedBackup(a.db, PW, { iterations: MIN_ITERATIONS });
  const { preview } = await openEncryptedBackup(bytes, PW);
  assert.equal(preview.movements, 7);
  assert.equal(preview.accounts, 3);
  assert.ok(preview.firstMovementAt <= preview.lastMovementAt);
  assert.equal(preview.hasRaw, false);
});

test('versión futura (del archivo y del esquema) se rechaza sin tocar nada', async () => {
  const a = await seededDb();
  const data = await exportAll(a.db);
  const before = await dump(a.db);
  const futureSchema = clone(data);
  futureSchema.schema_version = APP_SCHEMA_VERSION + 1;
  await assert.rejects(importAll(a.db, futureSchema), code('future_schema'));
  const futureFormat = clone(data);
  futureFormat.format_version = 2;
  await assert.rejects(importAll(a.db, futureFormat), code('unsupported_version'));
  assert.deepEqual(await dump(a.db), before);
  assert.equal(a.adapter.backups, 0, 'ni siquiera hizo respaldo previo');
});

test('respaldo de un esquema anterior (v1) se restaura con valores por omisión en columnas nuevas', async () => {
  const a = await seededDb();
  const data = clone(await exportAll(a.db));
  data.schema_version = 1;
  for (const t of ['budgets', 'recurring', 'installment_plans', 'goals', 'goal_contributions', 'debts']) delete data.tables[t];
  for (const m of data.tables.movements) delete m.notice_kind;
  data.tables.movements = data.tables.movements.filter((m) => m.id !== 7); // 7 es el plan de MSI
  data.tables.review_items = [];
  data.tables.schema_migrations = data.tables.schema_migrations.filter((r) => r.version <= 1);
  delete data.counts;
  const res = await importAll(a.db, data, { preBackup: false });
  assert.equal(res.counts.movements, 6);
  assert.equal((await a.db.query('SELECT COUNT(*) AS n FROM budgets'))[0].n, 0);
  assert.equal((await a.db.query('SELECT notice_kind FROM movements WHERE id = 1'))[0].notice_kind, null);
});

test('mode distinto de replace no se admite; sin respaldo previo posible se aborta', async () => {
  const a = await seededDb();
  const data = await exportAll(a.db);
  await assert.rejects(importAll(a.db, data, { mode: 'merge' }), code('bad_mode'));
  const failing = { ...a.db, backup: async () => { throw new Error('disco lleno'); } };
  const before = await dump(a.db);
  await assert.rejects(importAll(failing, clone(data)), code('prebackup_failed'));
  assert.deepEqual(await dump(a.db), before);
});

test('restauración grande: usa pocas sentencias (inserciones por lotes)', async () => {
  const a = await seededDb();
  const data = clone(await exportAll(a.db));
  const base = data.tables.movements[0];
  for (let i = 100; i < 3100; i++) data.tables.movements.push({ ...base, id: i, raw_id: null, refund_of: null, installment_plan_id: null });
  delete data.counts;
  let n = 0;
  const spy = { ...a.db, transaction: async (s) => { n = s.length; return a.db.transaction(s); } };
  await importAll(spy, data, { preBackup: false });
  assert.ok(n < 400, `sentencias: ${n}`);
  assert.equal((await a.db.query('SELECT COUNT(*) AS n FROM movements'))[0].n, 3007);
});
