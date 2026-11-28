import { assertKnown, buildInsert, buildUpdate } from './sql.js';

const COLUMNS = ['name', 'kind', 'parent_id', 'icon', 'color_token', 'system', 'archived', 'sort'];

export async function getCategory(db, id) {
  return (await db.query('SELECT * FROM categories WHERE id = ?', [id]))[0] ?? null;
}

export async function listCategories(db, { kind = null, includeArchived = false } = {}) {
  return db.query(
    'SELECT * FROM categories WHERE (? IS NULL OR kind = ?) AND (archived = 0 OR ?) ORDER BY sort, id',
    [kind, kind, includeArchived],
  );
}

export async function categoryByName(db, name, kind = null) {
  const rows = await db.query(
    'SELECT * FROM categories WHERE name = ? AND (? IS NULL OR kind = ?) ORDER BY archived, id LIMIT 1',
    [name, kind, kind],
  );
  return rows[0] ?? null;
}

export async function createCategory(db, fields) {
  assertKnown(fields, COLUMNS, 'createCategory');
  if (!fields.name || !fields.kind) throw new TypeError('createCategory: name y kind son obligatorios');
  const { sql, params } = buildInsert('categories', COLUMNS, fields);
  const { lastId } = await db.exec(sql, params);
  return getCategory(db, lastId);
}

export async function updateCategory(db, id, fields) {
  assertKnown(fields, COLUMNS, 'updateCategory');
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (entries.length) {
    const { sql, params } = buildUpdate('categories', entries, id);
    await db.exec(sql, params);
  }
  return getCategory(db, id);
}

export const archiveCategory = (db, id, archived = true) => updateCategory(db, id, { archived });
