// Validación estricta de un respaldo (forma, tipos, integridad referencial y contable) ANTES de tocar la base.
import { migrations } from '../db/migrations/index.js';
import { BackupError } from './errors.js';
import { TABLES, INSERT_ORDER, RAW_COLUMNS, SCHEMA_MIGRATIONS_COLS, columnsFor } from './spec.js';

const FORMAT = 'gastos-backup';
const SUPPORTED_FORMAT_VERSION = 1;
const APP_VERSION = migrations.length ? migrations[migrations.length - 1].version : 0;
const MAX_ROWS_TOTAL = 500_000;
const MAX_TEXT = 200_000;
const MAX_PROBLEMS = 50;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function checkValue(col, v, label, push) {
  switch (col.t) {
    case 'int':
      if (!Number.isSafeInteger(v)) return push(`${label}: debe ser un entero`);
      if (col.min !== undefined && v < col.min) return push(`${label}: debe ser >= ${col.min}`);
      break;
    case 'bool':
      if (v !== 0 && v !== 1) return push(`${label}: debe ser 0 o 1`);
      break;
    case 'real':
      if (typeof v !== 'number' || !Number.isFinite(v)) return push(`${label}: debe ser un número`);
      break;
    case 'text':
      if (typeof v !== 'string') return push(`${label}: debe ser texto`);
      if (v.length > MAX_TEXT) return push(`${label}: texto demasiado largo`);
      if (col.enum && !col.enum.includes(v)) return push(`${label}: valor no permitido`);
      if (col.json) { try { JSON.parse(v); } catch { return push(`${label}: JSON no válido`); } }
      break;
    default:
      push(`${label}: tipo desconocido`);
  }
  return undefined;
}

/** Valida filas contra un mapa de columnas. Devuelve filas normalizadas (solo columnas conocidas, con defaults). */
function checkTable(name, rows, colSpecs, colNames, push) {
  const out = [];
  rows.forEach((row, i) => {
    const label = `${name}[${i}]`;
    if (!isObj(row)) return push(`${label}: debe ser un objeto`);
    for (const k of Object.keys(row)) if (!colNames.includes(k)) push(`${label}.${k}: columna desconocida`);
    const clean = {};
    for (const c of colNames) {
      const spec = colSpecs[c];
      let v = own(row, c) ? row[c] : undefined;
      if (v === undefined) v = null;
      if (v === null) {
        if (spec.nn) {
          if (spec.def !== undefined && !own(row, c)) v = spec.def;
          else { push(`${label}.${c}: es obligatorio`); continue; }
        }
      } else checkValue(spec, v, `${label}.${c}`, push);
      clean[c] = v;
    }
    out.push(clean);
  });
  return out;
}

function topoSort(name, rows, col, push) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const done = new Set();
  const out = [];
  const state = new Map();
  const visit = (r) => {
    if (done.has(r.id)) return;
    if (state.get(r.id) === 1) { push(`${name}: referencia circular en ${col} (id ${r.id})`); return; }
    state.set(r.id, 1);
    const p = r[col];
    if (p !== null && byId.has(p)) visit(byId.get(p));
    state.set(r.id, 2);
    if (!done.has(r.id)) { done.add(r.id); out.push(r); }
  };
  for (const r of rows) visit(r);
  return out;
}

/**
 * Valida `data`. Errores de formato/versión lanzan BackupError siempre. Problemas de contenido se acumulan;
 * con collect=false lanzan invalid_data si hay alguno. -> { problems, tables, schemaVersion, counts, rawLinks, raw }
 */
export function validateBackup(data, { appSchemaVersion = APP_VERSION, collect = false } = {}) {
  if (!isObj(data) || data.format !== FORMAT) throw new BackupError('not_backup', 'Este archivo no es un respaldo de Gastos.');
  if (Number.isSafeInteger(data.format_version) && data.format_version > SUPPORTED_FORMAT_VERSION) {
    throw new BackupError('unsupported_version', 'Este respaldo se creó con una versión más nueva de Gastos. Actualiza la app para abrirlo.');
  }
  if (data.format_version !== SUPPORTED_FORMAT_VERSION) throw new BackupError('invalid_data', 'Versión de formato de respaldo no válida.');
  if (!Number.isSafeInteger(data.schema_version) || data.schema_version < 1) throw new BackupError('invalid_data', 'El respaldo no indica la versión del esquema.');
  if (data.schema_version > appSchemaVersion) {
    throw new BackupError('future_schema', `El respaldo viene de una versión más nueva de la app (esquema ${data.schema_version}; esta app llega al ${appSchemaVersion}). Actualiza Gastos para restaurarlo.`);
  }
  if (!isObj(data.tables)) throw new BackupError('invalid_data', 'El respaldo no contiene tablas.');

  const problems = [];
  const push = (m) => { if (problems.length < MAX_PROBLEMS) problems.push(m); };
  const v = data.schema_version;

  const known = new Set([...Object.keys(TABLES), 'schema_migrations', 'raw_notifications']);
  for (const k of Object.keys(data.tables)) if (!known.has(k)) push(`tabla desconocida: ${k}`);
  let total = 0;
  for (const [k, rows] of Object.entries(data.tables)) {
    if (!Array.isArray(rows)) { if (known.has(k)) push(`${k}: debe ser un arreglo`); continue; }
    total += rows.length;
  }
  if (total > MAX_ROWS_TOTAL) throw new BackupError('too_large', 'El respaldo tiene demasiados registros para esta versión de la app.');

  const tables = {};
  for (const name of Object.keys(TABLES)) {
    const t = TABLES[name];
    const rows = data.tables[name];
    if (t.since > v) {
      if (rows !== undefined && !(Array.isArray(rows) && rows.length === 0)) push(`${name}: no existe en el esquema ${v}`);
      tables[name] = [];
      continue;
    }
    if (!Array.isArray(rows)) { push(`falta la tabla ${name}`); tables[name] = []; continue; }
    tables[name] = checkTable(name, rows, t.cols, columnsFor(name, v), push);
  }

  // Claves primarias y UNIQUE.
  for (const name of Object.keys(TABLES)) {
    const t = TABLES[name];
    const seen = new Set();
    for (const r of tables[name]) {
      const key = t.pk.map((c) => r[c]).join('\u0001');
      if (seen.has(key)) push(`${name}: clave duplicada (${t.pk.map((c) => `${c}=${r[c]}`).join(', ')})`);
      seen.add(key);
    }
    for (const col of t.unique || []) {
      const u = new Set();
      for (const r of tables[name]) {
        if (r[col] === null || r[col] === undefined) continue;
        if (u.has(r[col])) push(`${name}: ${col} duplicado (${r[col]})`);
        u.add(r[col]);
      }
    }
  }

  // Claves foráneas.
  const ids = (n) => new Set(tables[n].map((r) => r.id));
  const idSets = Object.fromEntries(Object.keys(TABLES).map((n) => [n, ids(n)]));
  for (const name of Object.keys(TABLES)) {
    for (const [col, spec] of Object.entries(TABLES[name].cols)) {
      if (!spec.fk) continue;
      for (const r of tables[name]) {
        if (r[col] !== null && r[col] !== undefined && !idSets[spec.fk].has(r[col])) push(`${name}: ${col}=${r[col]} no existe en ${spec.fk}`);
      }
    }
  }

  // Splits: las partes suman el total del movimiento.
  const sums = new Map();
  for (const s of tables.movement_splits) sums.set(s.movement_id, (sums.get(s.movement_id) || 0) + s.amount_cents);
  for (const m of tables.movements) {
    const sum = sums.get(m.id);
    if (m.has_splits === 1) {
      if (sum === undefined) push(`movements: el movimiento ${m.id} dice tener partes pero no tiene`);
      else if (sum !== m.amount_cents) push(`movements: las partes del movimiento ${m.id} suman ${sum}, no ${m.amount_cents}`);
    } else if (sum !== undefined) push(`movements: el movimiento ${m.id} tiene partes pero has_splits=0`);
  }
  // Rangos de día del mes.
  for (const [tn, col] of [['accounts', 'statement_day'], ['accounts', 'payment_due_day'], ['debts', 'due_day']]) {
    for (const r of tables[tn] || []) if (r[col] !== null && r[col] !== undefined && (r[col] < 1 || r[col] > 31)) push(`${tn}: ${col} fuera de 1..31`);
  }

  // Orden de inserción seguro para auto-referencias.
  for (const name of Object.keys(TABLES)) {
    const t = TABLES[name];
    if (t.selfRef) tables[name] = topoSort(name, tables[name], t.selfRef, push);
  }

  // schema_migrations (informativa).
  const sm = data.tables.schema_migrations;
  if (sm !== undefined) {
    if (!Array.isArray(sm)) push('schema_migrations: debe ser un arreglo');
    else {
      const rows = checkTable('schema_migrations', sm, SCHEMA_MIGRATIONS_COLS, Object.keys(SCHEMA_MIGRATIONS_COLS), push);
      const max = rows.reduce((a, r) => Math.max(a, r.version), 0);
      if (rows.length && max !== v) push(`schema_migrations: la última versión (${max}) no coincide con schema_version (${v})`);
    }
  }
  // Avisos crudos (solo informativos: no se restauran).
  let raw = null;
  if (data.tables.raw_notifications !== undefined) {
    if (!Array.isArray(data.tables.raw_notifications)) push('raw_notifications: debe ser un arreglo');
    else raw = checkTable('raw_notifications', data.tables.raw_notifications, RAW_COLUMNS, Object.keys(RAW_COLUMNS), push);
  }
  // Enlaces a avisos crudos.
  const rawLinks = new Map();
  if (data.raw_links !== undefined) {
    if (!Array.isArray(data.raw_links)) push('raw_links: debe ser un arreglo');
    else data.raw_links.forEach((l, i) => {
      if (!isObj(l) || !Number.isSafeInteger(l.id) || typeof l.content_hash !== 'string') push(`raw_links[${i}]: forma no válida`);
      else rawLinks.set(l.id, l.content_hash);
    });
  }
  // Conteos declarados (detectan archivos truncados).
  if (data.counts !== undefined) {
    if (!isObj(data.counts)) push('counts: debe ser un objeto');
    else for (const [k, n] of Object.entries(data.counts)) {
      if (Array.isArray(data.tables[k]) && n !== data.tables[k].length) push(`counts.${k}: declara ${n} y hay ${data.tables[k].length}`);
    }
  }

  if (!collect && problems.length) {
    const more = problems.length > 1 ? ` (y ${problems.length - 1} problema(s) más)` : '';
    throw new BackupError('invalid_data', `El respaldo no es válido: ${problems[0]}${more}.`);
  }
  return {
    problems, tables, schemaVersion: v, rawLinks, raw,
    counts: Object.fromEntries(INSERT_ORDER.map((n) => [n, tables[n].length])),
  };
}
