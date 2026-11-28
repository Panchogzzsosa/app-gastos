// Utilidades para armar SQL parametrizado: los valores nunca se interpolan.
export function assertKnown(fields, allowed, what) {
  const bad = Object.keys(fields).filter((k) => !allowed.includes(k));
  if (bad.length) throw new TypeError(`${what}: campos desconocidos: ${bad.join(', ')}`);
}

export const toDb = (v) => (v === true ? 1 : v === false ? 0 : v === undefined ? null : v);

export function buildInsert(table, columns, fields) {
  const keys = columns.filter((c) => fields[c] !== undefined);
  return {
    sql: `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
    params: keys.map((k) => toDb(fields[k])),
  };
}

export function buildUpdate(table, entries, id, extra = {}) {
  const all = [...entries, ...Object.entries(extra)];
  return {
    sql: `UPDATE ${table} SET ${all.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`,
    params: [...all.map(([, v]) => toDb(v)), id],
  };
}

export const requireInt = (v, name, { min = -Infinity } = {}) => {
  if (!Number.isSafeInteger(v) || v < min) throw new RangeError(`${name} debe ser entero >= ${min}: ${v}`);
  return v;
};

export const likePattern = (text) => `%${String(text).replace(/[\\%_]/g, '\\$&')}%`;
