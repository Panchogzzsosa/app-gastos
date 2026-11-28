import test from 'node:test';
import assert from 'node:assert/strict';
import { wipeAllData, WIPE_PHRASE } from '../../app/js/backup/wipe.js';
import { saveBackupFile, bytesToBase64, base64ToBytes, readPickedFile } from '../../app/js/backup/files.js';
import { seededDb } from './helpers.js';

test('borrar todo: vacía los datos de JS, deja la semilla mínima y no toca los avisos crudos', async () => {
  const t = await seededDb();
  t.insertRaw({ text: 'x' });
  const nativeCalls = [];
  const res = await wipeAllData(t.db, { native: { wipeNativeData: () => { nativeCalls.push(1); return '{"ok":true}'; } } });
  assert.deepEqual(res, { jsWiped: true, nativeWiped: true });
  assert.equal(nativeCalls.length, 1);
  for (const tbl of ['movements', 'movement_splits', 'movement_tags', 'tags', 'rules', 'budgets', 'recurring', 'goals', 'debts', 'installment_plans', 'review_items', 'movement_history']) {
    assert.equal((await t.db.query(`SELECT COUNT(*) AS n FROM ${tbl}`))[0].n, 0, tbl);
  }
  const accounts = await t.db.query('SELECT name, kind FROM accounts');
  assert.deepEqual(accounts, [{ name: 'Efectivo', kind: 'cash' }]);
  assert.ok((await t.db.query('SELECT COUNT(*) AS n FROM categories'))[0].n >= 17);
  assert.equal((await t.db.query('SELECT COUNT(*) AS n FROM settings WHERE key = ?', ['theme']))[0].n, 0);
  assert.equal((await t.db.query('SELECT COUNT(*) AS n FROM raw_notifications'))[0].n, 1, 'el puente no permite borrar crudos: lo hace Java');
  assert.equal(WIPE_PHRASE, 'BORRAR');
});
test('borrar todo sin método nativo informa null; si el nativo falla informa false', async () => {
  const t = await seededDb();
  assert.equal((await wipeAllData(t.db)).nativeWiped, null);
  assert.equal((await wipeAllData(t.db, { native: { wipeNativeData: () => { throw new Error('x'); } } })).nativeWiped, false);
});
test('borrar es atómico: si falla, se conservan los datos', async () => {
  const t = await seededDb();
  const bad = { transaction: (s) => t.db.transaction([...s, { sql: 'INSERT INTO accounts (id) VALUES (1)', params: [] }]) };
  await assert.rejects(wipeAllData(bad));
  assert.equal((await t.db.query('SELECT COUNT(*) AS n FROM movements'))[0].n, 7);
});

test('base64 ida y vuelta (incluye bloques grandes)', () => {
  const big = new Uint8Array(200_000).map((_, i) => (i * 31) % 256);
  assert.deepEqual(base64ToBytes(bytesToBase64(big)), big);
});
test('saveBackupFile: puente con guardado inmediato', async () => {
  let args;
  const win = { GastosDB: { saveFile: (...a) => { args = a; return '{"ok":true,"saved":true}'; } } };
  const r = await saveBackupFile('r.gastosbak', new Uint8Array([1, 2, 3]), { win });
  assert.deepEqual(r, { ok: true, via: 'bridge' });
  assert.equal(args[0], 'r.gastosbak');
  assert.equal(args[2], 'AQID');
});
test('saveBackupFile: puente asíncrono (SAF), cancelado y con tiempo agotado', async () => {
  const win = { GastosDB: { saveFile: () => '{"ok":true,"pending":true,"token":"t1"}' } };
  const p = saveBackupFile('r', new Uint8Array(1), { win });
  win.__gastosSaveDone('t1', { ok: true });
  assert.deepEqual(await p, { ok: true, via: 'bridge' });
  const p2 = saveBackupFile('r', new Uint8Array(1), { win });
  win.__gastosSaveDone('t1', { ok: false, error: 'cancelled' });
  assert.equal((await p2).reason, 'cancelled');
  const p3 = saveBackupFile('r', new Uint8Array(1), { win, timeoutMs: 5 });
  assert.equal((await p3).reason, 'io');
});
test('saveBackupFile: en el teléfono sin saveFile avisa claro (no finge que guardó)', async () => {
  const r = await saveBackupFile('r', new Uint8Array(1), { win: { GastosDB: {} } });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no_save_method');
  assert.match(r.message, /no se guardó/);
});
test('saveBackupFile: navegador usa Blob + <a download>', async () => {
  const clicked = [];
  const doc = { createElement: () => ({ click() { clicked.push(this); }, remove() {} }), body: { appendChild() {} } };
  const win = { document: doc, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} } };
  const r = await saveBackupFile('r.gastosbak', new Uint8Array([1]), { win });
  assert.deepEqual(r, { ok: true, via: 'download' });
  assert.equal(clicked[0].download, 'r.gastosbak');
});
test('readPickedFile respeta el tope de tamaño', async () => {
  const f = new Blob([new Uint8Array(10)]);
  assert.equal((await readPickedFile(f)).length, 10);
  await assert.rejects(readPickedFile(f, { maxBytes: 5 }), RangeError);
  await assert.rejects(readPickedFile(null), RangeError);
});
