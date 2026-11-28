// Cliente JS del puente Java (docs/contracts/bridge.md). Toda la app habla con SQLite solo por aquí.
export class DbError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'DbError';
    this.code = code; // bad_sql | forbidden | constraint | io
  }
}

let injected = null;

/** Inyecta el adaptador (pruebas) o lo restablece con null. */
export function setBridge(adapter) {
  injected = adapter;
}

function currentAdapter() {
  if (injected) return injected;
  if (typeof window !== 'undefined' && window.GastosDB) return window.GastosDB;
  throw new DbError('io', 'Puente window.GastosDB no disponible');
}

// Solo valores tipados que el puente sabe enlazar; nada de objetos ni NaN.
function normalizeParam(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new TypeError('parámetro numérico no finito');
    return v;
  }
  throw new TypeError(`tipo de parámetro no soportado: ${typeof v}`);
}

function encodeParams(params = []) {
  return JSON.stringify(params.map(normalizeParam));
}

function encodeStatements(stmts) {
  return JSON.stringify(stmts.map((s) => ({ sql: s.sql, params: (s.params || []).map(normalizeParam) })));
}

function decode(json) {
  let res;
  try {
    res = JSON.parse(json);
  } catch {
    throw new DbError('io', 'Respuesta del puente no es JSON válido');
  }
  if (!res || res.ok !== true) throw new DbError(res?.error || 'io', res?.message);
  return res;
}

/** Crea un cliente sobre un adaptador (o una función que lo entregue). */
export function createDb(source = currentAdapter) {
  const adapter = () => (typeof source === 'function' ? source() : source);
  return {
    /** SELECT -> arreglo de filas; `rows.truncated` indica recorte a 2000 filas. */
    async query(sql, params) {
      const res = decode(adapter().query(sql, encodeParams(params)));
      const rows = res.rows;
      Object.defineProperty(rows, 'truncated', { value: Boolean(res.truncated) });
      return rows;
    },
    /** INSERT/UPDATE/DELETE/DDL -> {changes, lastId}. */
    async exec(sql, params) {
      const { changes, lastId } = decode(adapter().exec(sql, encodeParams(params)));
      return { changes, lastId };
    },
    /** Todo o nada. stmts: [{sql, params}] -> [{changes, lastId}]. */
    async transaction(stmts) {
      return decode(adapter().transaction(encodeStatements(stmts))).results;
    },
    /** Varios SELECT en una llamada. -> [{rows, truncated}]. */
    async queryBatch(stmts) {
      return decode(adapter().queryBatch(encodeStatements(stmts))).results;
    },
    /** Respaldo del archivo de la DB; null si el adaptador no lo ofrece. */
    async backup() {
      const a = adapter();
      return typeof a.backupDb === 'function' ? decode(a.backupDb()) : null;
    },
  };
}

export const db = createDb();
