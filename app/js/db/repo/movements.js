import { DbError } from '../bridge.js';
import { getAccount } from './accounts.js';
import { assertKnown, buildInsert, likePattern, requireInt, toDb } from './sql.js';

const INSERT_COLUMNS = [
  'kind', 'status', 'account_id', 'direction', 'amount_cents', 'original_currency', 'original_amount_cents',
  'category_id', 'merchant_raw', 'merchant_norm', 'description', 'notes', 'occurred_at', 'captured_at',
  'date_confidence', 'source', 'raw_id', 'parser_id', 'parser_version', 'confidence', 'income_type',
  'is_saving', 'transfer_group_id', 'refund_of', 'installment_plan_id', 'recurring_id',
];
const ALL_COLUMNS = [...INSERT_COLUMNS, 'created_at', 'updated_at'];
// Campos que el usuario/reglas pueden cambiar; cada cambio deja huella en movement_history.
const EDITABLE = [
  'kind', 'status', 'account_id', 'direction', 'amount_cents', 'original_currency', 'original_amount_cents',
  'category_id', 'merchant_raw', 'merchant_norm', 'description', 'notes', 'occurred_at', 'date_confidence',
  'income_type', 'is_saving', 'refund_of', 'installment_plan_id', 'recurring_id',
];
const ACTORS = ['user', 'rule', 'system'];
const COUNTABLE = "status IN ('confirmed','pending')";
const asText = (v) => (v === null || v === undefined ? null : String(v));

async function selectRow(db, id) {
  return (await db.query('SELECT * FROM movements WHERE id = ?', [id]))[0] ?? null;
}

/** Movimiento con sus partes (splits) y etiquetas. */
export async function getMovement(db, id) {
  const [[row], splits, tags] = (
    await db.queryBatch([
      { sql: 'SELECT * FROM movements WHERE id = ?', params: [id] },
      { sql: 'SELECT * FROM movement_splits WHERE movement_id = ? ORDER BY id', params: [id] },
      {
        sql: `SELECT t.id, t.name FROM movement_tags mt JOIN tags t ON t.id = mt.tag_id WHERE mt.movement_id = ? ORDER BY t.name`,
        params: [id],
      },
    ])
  ).map((r) => r.rows);
  return row ? { ...row, splits, tags } : null;
}

export async function getMovementByRawId(db, rawId) {
  const row = (await db.query('SELECT id FROM movements WHERE raw_id = ?', [rawId]))[0];
  return row ? getMovement(db, row.id) : null;
}

export async function insertMovement(db, fields) {
  assertKnown(fields, INSERT_COLUMNS, 'insertMovement');
  const now = Date.now();
  requireInt(fields.amount_cents, 'amount_cents', { min: 1 });
  requireInt(fields.occurred_at, 'occurred_at');
  if (!fields.kind || !fields.direction) throw new TypeError('insertMovement: kind y direction son obligatorios');
  const f = { source: 'manual', captured_at: now, ...fields };
  // Abono sin etiquetar: queda por clasificar y fuera de ingresos/ahorro (schema.md).
  if (f.kind === 'income' && f.income_type == null) {
    f.income_type = 'unclassified';
    f.status ??= 'review';
  }
  f.status ??= 'confirmed';
  const { sql, params } = buildInsert('movements', ALL_COLUMNS, { ...f, created_at: now, updated_at: now });
  const { lastId } = await db.exec(sql, params);
  return getMovement(db, lastId);
}

/** Idempotente por raw_id: reprocesar el mismo aviso devuelve el movimiento existente. */
export async function ensureMovementForRaw(db, fields) {
  if (fields.raw_id == null) throw new TypeError('ensureMovementForRaw: raw_id requerido');
  const existing = await getMovementByRawId(db, fields.raw_id);
  if (existing) return { movement: existing, created: false };
  try {
    return { movement: await insertMovement(db, fields), created: true };
  } catch (e) {
    // Carrera con otro procesador: la restricción UNIQUE(raw_id) gana.
    if (e instanceof DbError && e.code === 'constraint') {
      const again = await getMovementByRawId(db, fields.raw_id);
      if (again) return { movement: again, created: false };
    }
    throw e;
  }
}

export async function addMovementSource(db, movementId, rawId) {
  await db.exec('INSERT OR IGNORE INTO movement_sources (movement_id, raw_id) VALUES (?, ?)', [movementId, rawId]);
}

function historyStmt(movementId, ts, field, oldV, newV, actor) {
  return {
    sql: 'INSERT INTO movement_history (movement_id, ts, field, old_value, new_value, actor) VALUES (?, ?, ?, ?, ?, ?)',
    params: [movementId, ts, field, oldV, newV, actor],
  };
}

export const listHistory = (db, movementId) =>
  db.query('SELECT * FROM movement_history WHERE movement_id = ? ORDER BY id', [movementId]);

/** Cambia campos y registra cada diferencia en movement_history, todo en una transacción. */
export async function updateMovement(db, id, changes, { actor = 'user', now = Date.now() } = {}) {
  assertKnown(changes, EDITABLE, 'updateMovement');
  if (!ACTORS.includes(actor)) throw new RangeError(`actor inválido: ${actor}`);
  const cur = await selectRow(db, id);
  if (!cur) throw new Error(`movimiento ${id} no existe`);
  const diff = Object.entries(changes)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => [k, toDb(v)])
    .filter(([k, v]) => cur[k] !== v);
  if (!diff.length) return getMovement(db, id);

  const next = Object.fromEntries(diff);
  if ('amount_cents' in next) {
    requireInt(next.amount_cents, 'amount_cents', { min: 1 });
    if (cur.has_splits) throw new Error('movimiento dividido: usa splitMovement para cambiar el monto');
  }
  const stmts = [
    {
      sql: `UPDATE movements SET ${diff.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
      params: [...diff.map(([, v]) => v), now, id],
    },
    ...diff.map(([k, v]) => historyStmt(id, now, k, asText(cur[k]), asText(v), actor)),
  ];
  await db.transaction(stmts);
  return getMovement(db, id);
}

/** Divide el movimiento en partes por categoría; Σ partes debe ser exactamente el total. */
export async function splitMovement(db, id, parts, { actor = 'user', now = Date.now() } = {}) {
  const cur = await selectRow(db, id);
  if (!cur) throw new Error(`movimiento ${id} no existe`);
  if (!Array.isArray(parts) || parts.length < 2) throw new RangeError('una división necesita al menos 2 partes');
  parts.forEach((p, i) => requireInt(p.amount_cents, `partes[${i}].amount_cents`, { min: 1 }));
  const sum = parts.reduce((a, p) => a + p.amount_cents, 0);
  if (sum !== cur.amount_cents) throw new RangeError(`Σ partes (${sum}) ≠ total (${cur.amount_cents})`);

  const before = await db.query('SELECT category_id, amount_cents, note FROM movement_splits WHERE movement_id = ? ORDER BY id', [id]);
  const after = parts.map((p) => ({ category_id: p.category_id ?? null, amount_cents: p.amount_cents, note: p.note ?? null }));
  await db.transaction([
    { sql: 'DELETE FROM movement_splits WHERE movement_id = ?', params: [id] },
    ...after.map((p) => ({
      sql: 'INSERT INTO movement_splits (movement_id, category_id, amount_cents, note) VALUES (?, ?, ?, ?)',
      params: [id, p.category_id, p.amount_cents, p.note],
    })),
    { sql: 'UPDATE movements SET has_splits = 1, updated_at = ? WHERE id = ?', params: [now, id] },
    historyStmt(id, now, 'splits', before.length ? JSON.stringify(before) : null, JSON.stringify(after), actor),
  ]);
  return getMovement(db, id);
}

export async function unsplitMovement(db, id, { actor = 'user', now = Date.now() } = {}) {
  const before = await db.query('SELECT category_id, amount_cents, note FROM movement_splits WHERE movement_id = ? ORDER BY id', [id]);
  await db.transaction([
    { sql: 'DELETE FROM movement_splits WHERE movement_id = ?', params: [id] },
    { sql: 'UPDATE movements SET has_splits = 0, updated_at = ? WHERE id = ?', params: [now, id] },
    historyStmt(id, now, 'splits', before.length ? JSON.stringify(before) : null, null, actor),
  ]);
  return getMovement(db, id);
}

// ---------- etiquetas ----------

export async function addTag(db, movementId, name) {
  const clean = String(name).trim();
  if (!clean) throw new TypeError('etiqueta vacía');
  await db.exec('INSERT OR IGNORE INTO tags (name) VALUES (?)', [clean]);
  await db.exec(
    'INSERT OR IGNORE INTO movement_tags (movement_id, tag_id) SELECT ?, id FROM tags WHERE name = ?',
    [movementId, clean],
  );
}

export async function removeTag(db, movementId, name) {
  await db.exec(
    'DELETE FROM movement_tags WHERE movement_id = ? AND tag_id IN (SELECT id FROM tags WHERE name = ?)',
    [movementId, name],
  );
}

export const listTags = (db) => db.query('SELECT * FROM tags ORDER BY name');

// ---------- transferencias ----------

/**
 * Dos patas (out de origen, in de destino) con el mismo transfer_group_id, atómicas.
 * Hacia una cuenta de crédito la pata es `card_payment` (reduce deuda; no es gasto).
 */
export async function createTransfer(db, o) {
  const {
    from_account_id, to_account_id, amount_cents, occurred_at = Date.now(), is_saving = false,
    status = 'confirmed', source = 'manual', description = null, notes = null, category_id = null,
  } = o;
  requireInt(amount_cents, 'amount_cents', { min: 1 });
  if (from_account_id === to_account_id) throw new RangeError('origen y destino deben ser distintas cuentas');
  const [from, to] = await Promise.all([getAccount(db, from_account_id), getAccount(db, to_account_id)]);
  if (!from || !to) throw new Error('cuenta de origen o destino no existe');
  const kind = o.kind ?? (to.kind === 'credit' ? 'card_payment' : 'transfer');
  if (kind !== 'transfer' && kind !== 'card_payment') throw new RangeError(`kind inválido para transferencia: ${kind}`);

  const group = globalThis.crypto.randomUUID();
  const now = Date.now();
  const leg = (account_id, direction) =>
    buildInsert('movements', ALL_COLUMNS, {
      kind, status, account_id, direction, amount_cents, occurred_at, captured_at: now, source,
      description, notes, category_id, is_saving: is_saving ? 1 : 0, transfer_group_id: group,
      created_at: now, updated_at: now,
    });
  const [outRes, inRes] = await db.transaction([leg(from_account_id, 'out'), leg(to_account_id, 'in')]);
  return {
    transfer_group_id: group,
    out: await getMovement(db, outRes.lastId),
    in: await getMovement(db, inRes.lastId),
  };
}

export const listTransferLegs = (db, groupId) =>
  db.query('SELECT * FROM movements WHERE transfer_group_id = ? ORDER BY direction DESC, id', [groupId]);

// ---------- consulta ----------

export function whereFor(f) {
  const w = [];
  const p = [];
  const add = (sql, ...vals) => {
    w.push(sql);
    p.push(...vals);
  };
  if (f.from != null) add('m.occurred_at >= ?', f.from);
  if (f.to != null) add('m.occurred_at < ?', f.to);
  if (f.accountId != null) add('m.account_id = ?', f.accountId);
  if (f.categoryId != null) {
    add('(m.category_id = ? OR EXISTS (SELECT 1 FROM movement_splits s WHERE s.movement_id = m.id AND s.category_id = ?))', f.categoryId, f.categoryId);
  }
  if (f.merchant) {
    const pat = likePattern(f.merchant);
    add("(m.merchant_norm LIKE ? ESCAPE '\\' OR m.merchant_raw LIKE ? ESCAPE '\\')", pat, pat);
  }
  if (f.minCents != null) add('m.amount_cents >= ?', f.minCents);
  if (f.maxCents != null) add('m.amount_cents <= ?', f.maxCents);
  if (f.status) {
    const list = [].concat(f.status);
    add(`m.status IN (${list.map(() => '?').join(', ')})`, ...list);
  }
  if (f.kind) {
    const list = [].concat(f.kind);
    add(`m.kind IN (${list.map(() => '?').join(', ')})`, ...list);
  }
  if (f.tag) add('EXISTS (SELECT 1 FROM movement_tags mt JOIN tags t ON t.id = mt.tag_id WHERE mt.movement_id = m.id AND t.name = ?)', f.tag);
  if (f.text) {
    const pat = likePattern(f.text);
    add(
      "(m.merchant_raw LIKE ? ESCAPE '\\' OR m.merchant_norm LIKE ? ESCAPE '\\' OR m.description LIKE ? ESCAPE '\\' OR m.notes LIKE ? ESCAPE '\\')",
      pat, pat, pat, pat,
    );
  }
  return { where: w.length ? `WHERE ${w.join(' AND ')}` : '', params: p };
}

/**
 * Listado paginado (más recientes primero). Filtros: from/to (epoch, [from,to)), accountId, categoryId
 * (incluye partes), merchant, minCents/maxCents, status, kind, tag, text. limit máx. 500.
 */
export async function listMovements(db, filters = {}) {
  const { limit = 50, offset = 0 } = filters;
  const { where, params } = whereFor(filters);
  return db.query(
    `SELECT m.* FROM movements m ${where} ORDER BY m.occurred_at DESC, m.id DESC LIMIT ? OFFSET ?`,
    [...params, Math.min(Math.max(limit, 1), 500), Math.max(offset, 0)],
  );
}

export async function countMovements(db, filters = {}) {
  const { where, params } = whereFor(filters);
  return (await db.query(`SELECT COUNT(*) AS n FROM movements m ${where}`, params))[0].n;
}

/**
 * Totales del rango [from, to) con la semántica contable de schema.md:
 * gasto real = expense − refund (sin is_saving); ingreso = income salary|other;
 * unclassified/loan no cuentan; transfer/card_payment/adjustment y reversed quedan fuera.
 */
export async function periodSummary(db, { from, to }) {
  const row = (
    await db.query(
      `SELECT
         COALESCE(SUM(CASE WHEN kind = 'expense' AND is_saving = 0 THEN amount_cents END), 0) AS expense_cents,
         COALESCE(SUM(CASE WHEN kind = 'refund' AND is_saving = 0 THEN amount_cents END), 0) AS refund_cents,
         COALESCE(SUM(CASE WHEN kind = 'income' AND income_type IN ('salary','other') THEN amount_cents END), 0) AS income_cents,
         COALESCE(SUM(CASE WHEN kind = 'income' AND income_type = 'unclassified' THEN amount_cents END), 0) AS unclassified_income_cents,
         COALESCE(SUM(CASE WHEN is_saving = 1 AND direction = 'in' AND kind IN ('transfer','card_payment') THEN amount_cents END), 0) AS saved_cents
       FROM movements WHERE ${COUNTABLE} AND occurred_at >= ? AND occurred_at < ?`,
      [from, to],
    )
  )[0];
  return { ...row, spend_cents: row.expense_cents - row.refund_cents };
}
