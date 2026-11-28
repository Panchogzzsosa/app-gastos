import test from 'node:test';
import assert from 'node:assert/strict';
import { exportAll } from '../../app/js/backup/export.js';
import { importAll } from '../../app/js/backup/import.js';
import { validateBackup } from '../../app/js/backup/validate.js';
import { BackupError } from '../../app/js/backup/errors.js';
import { seededDb, dump } from './helpers.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const invalid = (re) => (e) => e instanceof BackupError && e.code === 'invalid_data' && re.test(e.message);

async function base() {
  const t = await seededDb();
  const data = await exportAll(t.db);
  return { ...t, data, before: await dump(t.db) };
}
/** Muta una copia, intenta importar, exige el rechazo y que la base no cambie. */
async function mustReject(mutate, re) {
  const { db, data, before } = await base();
  const bad = clone(data);
  mutate(bad.tables, bad);
  delete bad.counts; // para que cuente la regla probada y no el conteo
  await assert.rejects(importAll(db, bad), invalid(re));
  assert.deepEqual(await dump(db), before, 'la base no cambió');
}

test('splits que no suman el total del movimiento', () => mustReject((t) => { t.movement_splits[0].amount_cents += 1; }, /suman/));
test('movimiento con has_splits=1 sin partes', () => mustReject((t) => { t.movement_splits.length = 0; }, /dice tener partes/));
test('partes en un movimiento con has_splits=0', () => mustReject((t) => { t.movements.find((m) => m.id === 5).has_splits = 0; }, /has_splits=0/));
test('monto no entero (decimal)', () => mustReject((t) => { t.movements[0].amount_cents = 123.45; }, /entero/));
test('monto como texto', () => mustReject((t) => { t.movements[0].amount_cents = '12345'; }, /entero/));
test('monto cero o negativo viola CHECK', () => mustReject((t) => { t.movements[0].amount_cents = 0; }, /mayor|>= 1/));
test('monto fuera del rango seguro', () => mustReject((t) => { t.movements[0].amount_cents = 2 ** 60; }, /entero/));
test('clave foránea inexistente (cuenta)', () => mustReject((t) => { t.movements[0].account_id = 9999; }, /no existe en accounts/));
test('clave foránea inexistente (categoría de una parte)', () => mustReject((t) => { t.movement_splits[0].category_id = 9999; }, /no existe en categories/));
test('movimiento huérfano en historial', () => mustReject((t) => { t.movement_history[0].movement_id = 9999; }, /no existe en movements/));
test('id duplicado', () => mustReject((t) => { t.movements[1].id = t.movements[0].id; }, /duplicada/));
test('UNIQUE duplicado (etiqueta)', () => mustReject((t) => { t.tags[1].name = t.tags[0].name; }, /duplicado/));
test('valor fuera del enum', () => mustReject((t) => { t.movements[0].kind = 'robo'; }, /no permitido/));
test('booleano inválido', () => mustReject((t) => { t.accounts[0].archived = 2; }, /0 o 1/));
test('columna desconocida (no se acepta nada que el esquema no tenga)', () => mustReject((t) => { t.movements[0].evil = 'x'; }, /columna desconocida/));
test('columna NOT NULL nula', () => mustReject((t) => { t.movements[0].occurred_at = null; }, /obligatorio/));
test('tabla desconocida', () => mustReject((t) => { t.sqlite_master = []; }, /tabla desconocida/));
test('tabla requerida ausente', () => mustReject((t) => { delete t.movements; }, /falta la tabla movements/));
test('JSON interno corrupto en reglas', () => mustReject((t) => { t.rules[0].match_json = '{no es json'; }, /JSON no válido/));
test('referencia circular en categorías', () => mustReject((t) => { const c = t.categories.find((x) => x.id === 100); c.parent_id = 99; }, /circular/));
test('archivo truncado: los conteos declarados no coinciden', async () => {
  const { db, data } = await base();
  const bad = clone(data);
  bad.tables.movements.pop();
  await assert.rejects(importAll(db, bad), invalid(/./));
  assert.ok(validateBackup(bad, { collect: true }).problems.some((p) => /declara 7 y hay 6/.test(p)));
});
test('forma general inválida', async () => {
  const { db } = await base();
  for (const x of [null, [], 'texto', 42, {}, { format: 'otra-cosa' }]) {
    await assert.rejects(importAll(db, x), (e) => e instanceof BackupError && e.code === 'not_backup');
  }
  await assert.rejects(importAll(db, { format: 'gastos-backup', format_version: 1, schema_version: 'x', tables: {} }), invalid(/esquema/));
});
test('__proto__ y claves raras no contaminan nada', async () => {
  const { db, data } = await base();
  const text = JSON.stringify(data).replace('"tables":{', '"tables":{"__proto__":[],');
  await assert.rejects(importAll(db, JSON.parse(text)), invalid(/tabla desconocida/));
  assert.equal({}.polluted, undefined);
});

test('movimientos con auto-referencia (reembolso de uno posterior) se ordenan y restauran', async () => {
  const { db, data } = await base();
  const d = clone(data);
  // El reembolso (6) apunta al 1; se invierte para que el padre aparezca DESPUÉS en el archivo.
  d.tables.movements.reverse();
  d.tables.categories.reverse();
  delete d.counts;
  await importAll(db, d, { preBackup: false });
  assert.equal((await db.query('SELECT refund_of FROM movements WHERE id = 6'))[0].refund_of, 1);
  assert.equal((await db.query('SELECT parent_id FROM categories WHERE id = 99'))[0].parent_id, 100);
});

test('ATOMICIDAD: si falla a la mitad, no queda nada a medias', async () => {
  const { db, data, before } = await base();
  // Pasa la validación pero la base lo rechaza en la última sentencia (NOT NULL en una tabla fuera del respaldo).
  const sabotaged = { ...db, transaction: (stmts) => db.transaction([...stmts, { sql: 'INSERT INTO accounts (id) VALUES (?)', params: [424242] }]) };
  const target = await base();
  await target.db.exec('DELETE FROM movement_tags');
  const targetBefore = await dump(target.db);
  await assert.rejects(importAll({ ...target.db, transaction: (s) => target.db.transaction([...s, { sql: 'INSERT INTO accounts (id) VALUES (?)', params: [424242] }]) }, clone(data)),
    (e) => e instanceof BackupError && /No se cambió nada/.test(e.message));
  assert.deepEqual(await dump(target.db), targetBefore, 'todo igual: ni borrado ni inserciones parciales');
  assert.equal((await target.db.query('SELECT COUNT(*) AS n FROM accounts WHERE id = 424242'))[0].n, 0);
  void sabotaged; void before;
});

test('ATOMICIDAD (violación real a mitad de las inserciones)', async () => {
  const { db, data } = await base();
  const target = await base();
  const targetBefore = await dump(target.db);
  // Se corrompe una sentencia ya construida en medio de la lista: la restauración borra y reinserta, y esto la rompe.
  const spy = {
    ...target.db,
    transaction: (stmts) => {
      const i = stmts.findIndex((s) => s.sql.startsWith('INSERT INTO movements'));
      const broken = stmts.map((s, k) => (k === i + 1 ? { sql: 'INSERT INTO movements (id) VALUES (?)', params: [777] } : s));
      return target.db.transaction(broken);
    },
  };
  await assert.rejects(importAll(spy, clone(data)), BackupError);
  assert.deepEqual(await dump(target.db), targetBefore);
  void db;
});

test('validateBackup(collect) lista problemas en vez de lanzar', async () => {
  const { data } = await base();
  const bad = clone(data);
  bad.tables.movement_splits[0].amount_cents += 5;
  bad.tables.movements[0].account_id = 12345;
  delete bad.counts;
  const r = validateBackup(bad, { collect: true });
  assert.ok(r.problems.length >= 2);
});

test('exportAll avisa (sin ocultarlo) si los datos actuales no se podrían restaurar', async () => {
  const t = await seededDb();
  t.raw.exec('PRAGMA foreign_keys = OFF');
  t.raw.exec('UPDATE movement_splits SET amount_cents = amount_cents + 1 WHERE id = 1');
  const data = await exportAll(t.db);
  assert.ok(data.integrity_problems.length >= 1);
  assert.match(data.integrity_problems[0], /suman/);
});
