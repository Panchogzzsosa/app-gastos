import { extractAccount } from '../../parsers/normalizer.js';
import { assertKnown, buildInsert, buildUpdate, requireInt } from './sql.js';

const COLUMNS = [
  'name', 'kind', 'bank', 'last4', 'currency', 'opening_balance_cents', 'opening_date',
  'credit_limit_cents', 'statement_day', 'payment_due_day', 'manual_balance', 'archived', 'sort',
];

// Saldo = apertura + Σin − Σout de confirmed/pending desde opening_date (schema.md, semántica contable).
const SELECT_WITH_BALANCE = `
  SELECT a.*, a.opening_balance_cents + COALESCE(SUM(CASE WHEN m.direction = 'in' THEN m.amount_cents ELSE -m.amount_cents END), 0) AS balance_cents
  FROM accounts a
  LEFT JOIN movements m ON m.account_id = a.id AND m.status IN ('confirmed', 'pending') AND m.occurred_at >= a.opening_date`;

const digits = (v) => (v == null ? null : String(v).replace(/\D/g, '') || null);

export async function getAccount(db, id) {
  const rows = await db.query(`${SELECT_WITH_BALANCE} WHERE a.id = ? GROUP BY a.id`, [id]);
  return rows[0] ?? null;
}

export async function listAccounts(db, { includeArchived = false } = {}) {
  return db.query(`${SELECT_WITH_BALANCE} WHERE (a.archived = 0 OR ?) GROUP BY a.id ORDER BY a.sort, a.id`, [includeArchived]);
}

export async function accountBalance(db, id) {
  const a = await getAccount(db, id);
  if (!a) throw new Error(`cuenta ${id} no existe`);
  return a.balance_cents;
}

export async function createAccount(db, fields) {
  assertKnown(fields, COLUMNS, 'createAccount');
  if (!fields.name || !fields.kind) throw new TypeError('createAccount: name y kind son obligatorios');
  const now = Date.now();
  const f = { opening_date: now, ...fields, last4: digits(fields.last4), created_at: now };
  if (f.opening_balance_cents !== undefined) requireInt(f.opening_balance_cents, 'opening_balance_cents');
  const { sql, params } = buildInsert('accounts', [...COLUMNS, 'created_at'], f);
  const { lastId } = await db.exec(sql, params);
  return getAccount(db, lastId);
}

export async function updateAccount(db, id, fields) {
  assertKnown(fields, COLUMNS, 'updateAccount');
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (entries.length) {
    const f = entries.map(([k, v]) => [k, k === 'last4' ? digits(v) : v]);
    const { sql, params } = buildUpdate('accounts', f, id);
    await db.exec(sql, params);
  }
  return getAccount(db, id);
}

export const archiveAccount = (db, id, archived = true) => updateAccount(db, id, { archived });

/** Alias: varios últimos dígitos (p. ej. '1428' y '51428') que apuntan a la misma cuenta. */
export async function addAlias(db, accountId, { bank = null, last4, label = null }) {
  const l4 = digits(last4);
  if (!l4) throw new TypeError('addAlias: last4 obligatorio');
  const { lastId } = await db.exec(
    'INSERT INTO account_aliases (account_id, bank, last4, label) VALUES (?, ?, ?, ?)',
    [accountId, bank, l4, label],
  );
  return (await db.query('SELECT * FROM account_aliases WHERE id = ?', [lastId]))[0];
}

export const listAliases = (db, accountId) =>
  db.query('SELECT * FROM account_aliases WHERE account_id = ? ORDER BY id', [accountId]);

export async function removeAlias(db, aliasId) {
  await db.exec('DELETE FROM account_aliases WHERE id = ?', [aliasId]);
}

/**
 * Cuenta por últimos dígitos: busca exacto en cuenta y alias; si llegaron más de 4 dígitos
 * reintenta con los últimos 4. Prefiere cuentas activas y, si se indica, del mismo banco.
 */
export async function resolveAccountByLast4(db, last4, { bank = null } = {}) {
  const l4 = digits(last4);
  if (!l4) return null;
  const candidates = l4.length > 4 ? [l4, l4.slice(-4)] : [l4];
  for (const c of candidates) {
    const rows = await db.query(
      `SELECT a.id FROM accounts a
       WHERE a.last4 = ? OR a.id IN (SELECT account_id FROM account_aliases WHERE last4 = ?)
       ORDER BY a.archived, (a.bank IS ?) DESC, a.id LIMIT 1`,
      [c, c, bank],
    );
    if (rows.length) return getAccount(db, rows[0].id);
  }
  return null;
}

// ---------- asistente inicial y cuentas sin identificar ----------

const KINDS = ['cash', 'debit', 'checking', 'savings', 'credit', 'investment', 'other'];
const last4Of = (v) => {
  const d = digits(v);
  return d ? d.slice(-4) : null;
};
const checkDay = (v, name) => {
  if (v != null && !(Number.isInteger(v) && v >= 1 && v <= 31)) throw new RangeError(`${name} debe estar entre 1 y 31`);
};

/**
 * Crea cuentas y sus alias en UNA transacción (todo o nada). Cada `last4s` se normaliza a los últimos 4
 * dígitos (el procesador compara exacto); la primera queda además en accounts.last4. Un last4 repetido
 * entre cuentas del mismo llamado es ambiguo y se rechaza. En crédito el saldo inicial debe ser <= 0.
 * @returns {Promise<{accountIds:number[], accounts:object[]}>}
 */
export async function setupFromOnboarding(db, { accounts }, { now = Date.now() } = {}) {
  if (!Array.isArray(accounts) || !accounts.length) throw new TypeError('setupFromOnboarding: accounts requerido');
  const seen = new Set();
  const stmts = [];
  for (const a of accounts) {
    if (!a?.name || !String(a.name).trim()) throw new TypeError('cuenta sin nombre');
    if (!KINDS.includes(a.kind)) throw new RangeError(`kind inválido: ${a.kind}`);
    const opening = a.opening_balance_cents ?? 0;
    requireInt(opening, 'opening_balance_cents');
    if (a.kind === 'credit' && opening > 0) throw new RangeError('crédito: la deuda inicial va en negativo');
    if (a.kind !== 'credit' && (a.credit_limit_cents != null || a.statement_day != null || a.payment_due_day != null)) {
      throw new RangeError('límite/corte/fecha de pago solo aplican a crédito');
    }
    if (a.credit_limit_cents != null) requireInt(a.credit_limit_cents, 'credit_limit_cents', { min: 1 });
    checkDay(a.statement_day, 'statement_day');
    checkDay(a.payment_due_day, 'payment_due_day');
    const l4s = [...new Set((a.last4s ?? []).map(last4Of).filter(Boolean))];
    for (const l of l4s) {
      if (seen.has(l)) throw new RangeError(`los últimos dígitos ${l} se repiten entre cuentas`);
      seen.add(l);
    }
    stmts.push({
      sql: `INSERT INTO accounts (name, kind, bank, last4, opening_balance_cents, opening_date, credit_limit_cents,
              statement_day, payment_due_day, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [String(a.name).trim(), a.kind, a.bank ?? null, l4s[0] ?? null, opening, a.opening_date ?? now,
        a.credit_limit_cents ?? null, a.statement_day ?? null, a.payment_due_day ?? null, stmts.length, now],
      account: true,
    });
    for (const l of l4s) {
      // MAX(id) es la cuenta recién insertada: la transacción es exclusiva y secuencial.
      stmts.push({
        sql: 'INSERT INTO account_aliases (account_id, bank, last4, label) VALUES ((SELECT MAX(id) FROM accounts), ?, ?, NULL)',
        params: [a.bank ?? null, l],
      });
    }
  }
  const results = await db.transaction(stmts.map(({ sql, params }) => ({ sql, params })));
  const accountIds = results.filter((_, i) => stmts[i].account).map((r) => r.lastId);
  const rows = await Promise.all(accountIds.map((id) => getAccount(db, id)));
  return { accountIds, accounts: rows };
}

const HINT_PAGE = 2000;
const HINT_MAX_ROWS = 20000;
const UNMAPPED_SQL = `
  SELECT m.id, m.amount_cents, m.occurred_at, r.title, r.text, r.big_text, r.sub_text
  FROM movements m JOIN raw_notifications r
    ON r.id = m.raw_id OR r.id IN (SELECT ms.raw_id FROM movement_sources ms WHERE ms.movement_id = m.id)
  WHERE m.account_id IS NULL AND m.status != 'reversed'
  ORDER BY m.id, r.id LIMIT ? OFFSET ?`;

function hintOf(row) {
  for (const t of [row.text, row.big_text, row.title, row.sub_text]) {
    if (!t) continue;
    const { accountLast4, accountHintRaw } = extractAccount(t);
    if (accountLast4) return { last4: accountLast4, hint: accountHintRaw };
  }
  return null;
}

/** Primer hint por movimiento sin cuenta, leyendo sus avisos crudos (movements.raw_id o movement_sources). */
async function* unmappedWithHints(db) {
  const done = new Set();
  for (let offset = 0; offset < HINT_MAX_ROWS; offset += HINT_PAGE) {
    const rows = await db.query(UNMAPPED_SQL, [HINT_PAGE, offset]);
    for (const row of rows) {
      if (done.has(row.id)) continue;
      const h = hintOf(row);
      if (!h) continue;
      done.add(row.id);
      yield { id: row.id, amount_cents: row.amount_cents, occurred_at: row.occurred_at, ...h };
    }
    if (rows.length < HINT_PAGE) break;
  }
}

/**
 * Últimos 4 dígitos vistos en avisos de movimientos con account_id NULL, para ofrecer "¿a qué cuenta
 * pertenece *1428?". [{last4, hints:[crudos], count, total_cents, first_at, last_at}] por count desc. Tope 100.
 */
export async function listUnmappedAccountsHints(db, { limit = 20 } = {}) {
  const by = new Map();
  for await (const m of unmappedWithHints(db)) {
    const g = by.get(m.last4) ?? by.set(m.last4, { last4: m.last4, hints: new Set(), count: 0, total_cents: 0, first_at: m.occurred_at, last_at: m.occurred_at }).get(m.last4);
    g.hints.add(m.hint);
    g.count++;
    g.total_cents += m.amount_cents;
    g.first_at = Math.min(g.first_at, m.occurred_at);
    g.last_at = Math.max(g.last_at, m.occurred_at);
  }
  return [...by.values()]
    .map((g) => ({ ...g, hints: [...g.hints].sort() }))
    .sort((a, b) => b.count - a.count || (a.last4 < b.last4 ? -1 : 1))
    .slice(0, Math.min(Math.max(limit, 1), 100));
}

/**
 * Asigna a `account_id` los movimientos con account_id NULL cuyo aviso menciona ese last4 (deja huella en
 * movement_history, actor 'user'). Con addAlias (def. true) registra el alias si la cuenta aún no lo
 * resuelve, para que los avisos futuros caigan solos. No toca review_items ni status.
 * @returns {Promise<{updated:number, ids:number[]}>}
 */
export async function reassignUnmapped(db, { last4, account_id }, { addAlias: alias = true, now = Date.now() } = {}) {
  const l4 = last4Of(last4);
  if (!l4) throw new TypeError('reassignUnmapped: last4 requerido');
  const account = await getAccount(db, account_id);
  if (!account) throw new Error(`cuenta ${account_id} no existe`);
  const ids = [];
  for await (const m of unmappedWithHints(db)) if (m.last4 === l4) ids.push(m.id);
  const stmts = [];
  if (alias) {
    const current = await resolveAccountByLast4(db, l4);
    if (current?.id !== account_id) {
      stmts.push({ sql: 'INSERT INTO account_aliases (account_id, bank, last4, label) VALUES (?, ?, ?, NULL)', params: [account_id, account.bank ?? null, l4] });
    }
  }
  for (const id of ids) {
    stmts.push(
      { sql: 'UPDATE movements SET account_id = ?, updated_at = ? WHERE id = ? AND account_id IS NULL', params: [account_id, now, id] },
      {
        sql: "INSERT INTO movement_history (movement_id, ts, field, old_value, new_value, actor) VALUES (?, ?, 'account_id', NULL, ?, 'user')",
        params: [id, now, String(account_id)],
      },
    );
  }
  if (stmts.length) await db.transaction(stmts);
  return { updated: ids.length, ids };
}
