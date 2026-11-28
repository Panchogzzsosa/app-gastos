// Adaptador de prueba con la misma firma que window.GastosDB, sobre node:sqlite en memoria.
// Replica las reglas de rechazo de docs/contracts/bridge.md y el enlace de parámetros tipados.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { createDb } from '../../app/js/db/bridge.js';
import { migrate } from '../../app/js/db/migrate.js';

const MAX_ROWS = 2000;

// DDL de las tablas de Java (copia de docs/contracts/schema.md) + trigger append-only.
const JAVA_DDL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS raw_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  package TEXT NOT NULL, sbn_key TEXT NOT NULL,
  post_time INTEGER NOT NULL, received_at INTEGER NOT NULL,
  title TEXT, text TEXT, big_text TEXT, sub_text TEXT,
  content_hash TEXT NOT NULL,
  redacted INTEGER NOT NULL DEFAULT 0,
  processed_at INTEGER, process_status TEXT,
  UNIQUE(package, sbn_key, post_time, content_hash));
CREATE TABLE IF NOT EXISTS listener_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT NOT NULL, detail TEXT);
CREATE TRIGGER IF NOT EXISTS raw_notifications_append_only BEFORE UPDATE ON raw_notifications
WHEN NEW.id IS NOT OLD.id OR NEW.package IS NOT OLD.package OR NEW.sbn_key IS NOT OLD.sbn_key
  OR NEW.post_time IS NOT OLD.post_time OR NEW.received_at IS NOT OLD.received_at
  OR NEW.title IS NOT OLD.title OR NEW.text IS NOT OLD.text OR NEW.big_text IS NOT OLD.big_text
  OR NEW.sub_text IS NOT OLD.sub_text OR NEW.content_hash IS NOT OLD.content_hash
  OR NEW.redacted IS NOT OLD.redacted
BEGIN SELECT RAISE(ABORT, 'raw_notifications es append-only'); END;
CREATE TRIGGER IF NOT EXISTS raw_notifications_no_delete_unprocessed BEFORE DELETE ON raw_notifications
WHEN OLD.processed_at IS NULL
BEGIN SELECT RAISE(ABORT, 'solo se borran filas procesadas'); END;
`;

class Forbidden extends Error {}
class BadSql extends Error {}

// Quita literales y comentarios para analizar la forma de la sentencia sin falsos positivos.
function skeleton(sql) {
  let out = '';
  for (let i = 0; i < sql.length; ) {
    const c = sql[i];
    if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
      out += ' ';
    } else if (c === "'") {
      i++;
      while (i < sql.length && !(sql[i] === "'" && sql[i + 1] !== "'")) i += sql[i] === "'" ? 2 : 1;
      i++;
      out += "''";
    } else if (c === '"' || c === '`' || c === '[') {
      const close = c === '[' ? ']' : c;
      const end = sql.indexOf(close, i + 1);
      out += sql.slice(i + 1, end < 0 ? sql.length : end).replace(/;/g, '_');
      i = end < 0 ? sql.length : end + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out.replace(/\s+/g, ' ').trim().toLowerCase();
}

const PROTECTED = '(?:main\\.)?(raw_notifications|listener_events)\\b';
const PROTECTED_WRITE = new RegExp(
  `^(?:update(?: or \\w+)?|delete from|drop table(?: if exists)?|alter table|replace into|insert or replace into) ${PROTECTED}`,
);
const ALLOWED_RAW_UPDATE = 'update raw_notifications set processed_at=?,process_status=? where id=?';

function validate(sql, { select }) {
  if (typeof sql !== 'string' || !sql.trim()) throw new BadSql('SQL vacío');
  let s = skeleton(sql);
  if (s.endsWith(';')) s = s.slice(0, -1).trim();
  if (s.includes(';')) throw new Forbidden('múltiples sentencias');
  if (/\b(attach|detach|pragma|load_extension|vacuum)\b/.test(s)) throw new Forbidden('sentencia no permitida');
  const isSelect = /^(select|with)\b/.test(s);
  if (select && !isSelect) throw new Forbidden('solo SELECT/WITH');
  if (!select) {
    if (/^select\b/.test(s)) throw new BadSql('use query() para SELECT');
    if (/^(begin|commit|rollback|end|savepoint|release)\b/.test(s)) throw new Forbidden('transacciones solo vía transaction()');
    if (s.replace(/ /g, '') !== ALLOWED_RAW_UPDATE.replace(/ /g, '')) {
      if (PROTECTED_WRITE.test(s) || /^drop trigger\b.*raw_notifications/.test(s)) {
        throw new Forbidden('tabla append-only');
      }
    }
  }
}

// Parámetros tipados: entero -> INTEGER (BigInt), decimal -> REAL, boolean -> 0/1, null -> NULL.
function bind(params) {
  if (!Array.isArray(params)) throw new BadSql('params debe ser un arreglo');
  return params.map((v) => {
    if (v === null) return null;
    if (typeof v === 'boolean') return v ? 1n : 0n;
    if (typeof v === 'number') return Number.isInteger(v) ? BigInt(v) : v;
    if (typeof v === 'string') return v;
    throw new BadSql(`parámetro no soportado: ${typeof v}`);
  });
}

const plain = (row) => ({ ...row });

function failure(e) {
  if (e instanceof Forbidden) return { ok: false, error: 'forbidden', message: e.message };
  if (e instanceof BadSql) return { ok: false, error: 'bad_sql', message: e.message };
  if (e && (e.errcode & 0xff) === 19) return { ok: false, error: 'constraint', message: e.message };
  return { ok: false, error: 'bad_sql', message: String(e?.message ?? e) };
}

export function createTestAdapter(raw) {
  const select = (sql, params) => {
    validate(sql, { select: true });
    const all = raw.prepare(sql).all(...bind(params)).map(plain);
    return { rows: all.slice(0, MAX_ROWS), truncated: all.length > MAX_ROWS };
  };
  const write = (sql, params) => {
    validate(sql, { select: false });
    const r = raw.prepare(sql).run(...bind(params));
    return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
  };
  const guard = (fn) => {
    try {
      return JSON.stringify({ ok: true, ...fn() });
    } catch (e) {
      return JSON.stringify(failure(e));
    }
  };
  const batch = (stmtsJson, run) => {
    const stmts = JSON.parse(stmtsJson);
    return stmts.map((s) => run(s.sql, s.params ?? []));
  };
  const adapter = {
    backups: 0,
    query: (sql, paramsJson) => guard(() => select(sql, JSON.parse(paramsJson))),
    exec: (sql, paramsJson) => guard(() => write(sql, JSON.parse(paramsJson))),
    queryBatch: (stmtsJson) => guard(() => ({ results: batch(stmtsJson, select) })),
    transaction: (stmtsJson) =>
      guard(() => {
        const stmts = JSON.parse(stmtsJson);
        stmts.forEach((s) => validate(s.sql, { select: false }));
        raw.exec('BEGIN IMMEDIATE');
        try {
          const results = stmts.map((s) => write(s.sql, s.params ?? []));
          raw.exec('COMMIT');
          return { results };
        } catch (e) {
          raw.exec('ROLLBACK');
          throw e;
        }
      }),
    backupDb: () => {
      adapter.backups++;
      return JSON.stringify({ ok: true, path: ':memory:' });
    },
  };
  return adapter;
}

/** Inserta un aviso crudo directo (sin pasar por las reglas del puente: lo hace el servicio Java). */
export function insertRawNotification(raw, fields = {}) {
  const now = Date.now();
  const r = {
    package: 'com.bancomer.mbanking',
    sbn_key: `key-${Math.random().toString(36).slice(2)}`,
    post_time: now,
    received_at: now,
    title: 'BBVA',
    text: 'Compra por $100.00',
    big_text: null,
    sub_text: null,
    redacted: 0,
    ...fields,
  };
  r.content_hash ??= createHash('sha256').update(`${r.title}|${r.text}|${r.big_text}`).digest('hex');
  const res = raw
    .prepare(
      `INSERT INTO raw_notifications (package, sbn_key, post_time, received_at, title, text, big_text, sub_text, content_hash, redacted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(r.package, r.sbn_key, r.post_time, r.received_at, r.title, r.text, r.big_text, r.sub_text, r.content_hash, r.redacted);
  return Number(res.lastInsertRowid);
}

/** DB en memoria lista para usar: { db, adapter, raw, insertRaw, close }. */
export async function makeTestDb({ migrate: runMigrations = true } = {}) {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  raw.exec(JAVA_DDL);
  const adapter = createTestAdapter(raw);
  const db = createDb(adapter);
  if (runMigrations) await migrate(db);
  return { db, adapter, raw, insertRaw: (f) => insertRawNotification(raw, f), close: () => raw.close() };
}
