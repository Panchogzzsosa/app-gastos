// Procesador de avisos crudos → movimientos (docs/contracts/parser.md §Procesador + Adenda).
// Todas las lecturas ocurren antes; las escrituras de UNA notificación van en UNA transacción
// (el puente no permite leer entre sentencias, por eso los vínculos usan subselect por raw_id UNIQUE).
import { findDuplicate, mergeFields, noticeFromMovement } from './dedupe.js';
import { applyRule, normalizeMerchant, selectRule } from './rules.js';
import { MIN_MS } from './time.js';
import { detectReversals, linkRefunds, pairTransfers } from './transfers.js';

const LOCK_KEY = 'processor_lock';
const LOCK_TTL_MS = 60000;
let running = false; // candado en memoria; el de la DB cubre otro contexto (WebView vs. trabajo)

const rowsOf = async (db, sql, params = []) => { const r = await db.query(sql, params); return Array.isArray(r) ? r : r.rows; };
const tier = (c) => (c >= 0.8 ? 'confirmed' : c >= 0.5 ? 'pending' : 'review');
const RANK = { review: 0, pending: 1, confirmed: 2 };
const capStatus = (s, max) => (RANK[s] > RANK[max] ? max : s);
const IGNORED_REASONS = new Set(['sensitive', 'package_not_allowed', 'empty']);
const MOVEMENT_KIND = { CARGO_TARJETA: ['expense', 'out'], CARGO_CUENTA: ['expense', 'out'], ABONO: ['income', 'in'], TRANSFER_OUT: ['transfer', 'out'],
  TRANSFER_IN: ['income', 'in'], PAGO_TDC: ['card_payment', 'out'], RETIRO_ATM: ['transfer', 'out'] };

/** Estado de `process_status` según la razón de parseRaw. */
export const statusForReason = (reason) => (IGNORED_REASONS.has(reason) ? 'ignored' : 'failed');

async function acquireLock(db, now) {
  const a = await db.exec('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', [LOCK_KEY, String(now)]);
  if (a.changes === 1) return true;
  const b = await db.exec('UPDATE settings SET value = ? WHERE key = ? AND CAST(value AS INTEGER) < ?', [String(now), LOCK_KEY, now - LOCK_TTL_MS]);
  return b.changes === 1;
}
const releaseLock = (db, now) => db.exec('DELETE FROM settings WHERE key = ? AND value = ?', [LOCK_KEY, String(now)]);

function resolveAccount(cand, accounts, aliases) {
  if (!cand.accountLast4) return null;
  const ids = new Set();
  for (const a of accounts) if (a.last4 === cand.accountLast4) ids.add(a.id);
  for (const al of aliases) if (al.last4 === cand.accountLast4) ids.add(al.account_id);
  return ids.size === 1 ? [...ids][0] : null; // ambigua = sin cuenta + revisión
}

async function existingNotices(db, cand, parseRaw) {
  const rows = await rowsOf(db, `SELECT * FROM movements WHERE amount_cents = ? AND direction = ? AND status != 'reversed' AND occurred_at BETWEEN ? AND ?`,
    [cand.amountCents, cand.direction, cand.occurredAt - 10 * MIN_MS, cand.occurredAt + 10 * MIN_MS]);
  const out = [];
  for (const m of rows) {
    const srcs = await rowsOf(db, 'SELECT r.* FROM movement_sources ms JOIN raw_notifications r ON r.id = ms.raw_id WHERE ms.movement_id = ?', [m.id]);
    const kinds = srcs.map((r) => parseRaw(r).candidate?.kind).filter(Boolean);
    out.push({ ...noticeFromMovement(m, kinds), row: m });
  }
  return out;
}

const markProcessed = (rawId, now, status) => ({ sql: 'UPDATE raw_notifications SET processed_at=?, process_status=? WHERE id=?', params: [now, status, rawId] });
const historyStmt = (rawId, now, field, oldV, newV, actor) => ({ sql: 'INSERT INTO movement_history (movement_id, ts, field, old_value, new_value, actor) SELECT id, ?, ?, ?, ?, ? FROM movements WHERE raw_id = ?', params: [now, field, oldV, newV, actor, rawId] });

async function processOne(ctx, raw) {
  const { db, now, parseRaw, isSensitive, accounts, aliases, rules } = ctx;
  const done = async (status, extra = []) => { await db.transaction([...extra, markProcessed(raw.id, now, status)]); return status; };
  const already = await rowsOf(db, 'SELECT 1 AS x FROM movements WHERE raw_id = ? UNION SELECT 1 FROM movement_sources WHERE raw_id = ?', [raw.id, raw.id]);
  if (already.length) return done('parsed'); // reprocesar no duplica nada
  if (isSensitive(raw)) return done('ignored');
  const parsed = parseRaw(raw);
  if (!parsed.candidate) return done(statusForReason(parsed.reason));
  const c = parsed.candidate;
  if (!Number.isSafeInteger(c.amountCents) || c.amountCents <= 0) return done('failed');

  const accountId = resolveAccount(c, accounts, aliases);
  const [baseKind, direction] = MOVEMENT_KIND[c.kind] || (c.direction === 'in' ? ['income', 'in'] : ['expense', 'out']);
  const reasons = [];
  let status = c.kind === 'DESCONOCIDO' ? 'review' : tier(c.confidence ?? 0);
  if (status !== 'confirmed') reasons.push('low_confidence');
  if (accountId == null) reasons.push('account_unmapped');
  const merchantNorm = c.merchantNorm ?? normalizeMerchant(c.merchantRaw);
  const unclassifiedIn = baseKind === 'income';

  // Dedupe semántica contra movimientos cercanos.
  const notices = await existingNotices(db, { ...c, accountId }, parseRaw);
  const dup = findDuplicate({ kind: c.kind, accountId, amountCents: c.amountCents, direction, merchantNorm, occurredAt: c.occurredAt }, notices);
  if (dup.action === 'merge') {
    const t = dup.target, f = mergeFields(t, { merchantNorm, occurredAt: c.occurredAt, dateConfidence: c.dateConfidence, accountId });
    const stmts = [{ sql: 'UPDATE movements SET merchant_norm=?, merchant_raw=COALESCE(merchant_raw, ?), occurred_at=?, date_confidence=?, account_id=?, updated_at=? WHERE id=?',
      params: [f.merchantNorm, c.merchantRaw ?? null, f.occurredAt, f.dateConfidence ?? t.row.date_confidence, f.accountId, now, t.id] },
    { sql: 'INSERT OR IGNORE INTO movement_sources (movement_id, raw_id) VALUES (?, ?)', params: [t.id, raw.id] },
    { sql: 'INSERT INTO movement_history (movement_id, ts, field, old_value, new_value, actor) VALUES (?, ?, ?, ?, ?, ?)', params: [t.id, now, 'merged_raw', null, String(raw.id), 'system'] }];
    return done('parsed', stmts);
  }
  if (dup.action === 'possible_duplicate') reasons.push('possible_duplicate');

  // Reglas.
  const cur = { category_id: null, merchant_norm: merchantNorm, kind: baseKind, income_type: unclassifiedIn ? 'unclassified' : null, is_saving: 0, account_id: accountId };
  const sel = selectRule(rules, { bank: c.bank, accountLast4: c.accountLast4, kind: baseKind, noticeKind: c.kind, merchantRaw: c.merchantRaw, merchantNorm, amountCents: c.amountCents });
  let applied = null;
  if (sel) applied = applyRule(sel.rule, cur);
  const ruleStmts = [];
  if (applied) {
    ruleStmts.push({ sql: 'UPDATE rules SET hits = hits + 1, last_hit_at = ? WHERE id = ?', params: [now, sel.rule.id] });
    if (applied.ignore) return done('ignored', ruleStmts);
  }
  const m = { ...cur, ...(applied?.patch ?? {}) };
  const ruleClassified = !!applied && (m.category_id != null || m.income_type !== cur.income_type || m.kind !== cur.kind);
  if (m.income_type === 'unclassified') { reasons.push('unclassified_income'); status = capStatus(status, 'pending'); }
  // Adenda: CARGO_CUENTA / ABONO sin comercio nunca pasan a confirmed por sí solos.
  if ((c.kind === 'CARGO_CUENTA' || c.kind === 'ABONO') && !merchantNorm && !ruleClassified) { reasons.push('no_merchant'); status = capStatus(status, 'pending'); }
  if (status === 'review' && !reasons.includes('low_confidence')) reasons.push('low_confidence');

  const stmts = [{
    sql: `INSERT INTO movements (kind, status, account_id, direction, amount_cents, category_id, merchant_raw, merchant_norm, occurred_at, captured_at, date_confidence,
      source, raw_id, parser_id, parser_version, confidence, income_type, is_saving, notice_kind, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    params: [m.kind, status, m.account_id, direction, c.amountCents, m.category_id, c.merchantRaw ?? null, m.merchant_norm, c.occurredAt, raw.post_time, c.dateConfidence || 'high',
      'notification', raw.id, c.parserId ?? parsed.parserId ?? null, c.parserVersion ?? null, c.confidence ?? null, m.income_type, m.is_saving ? 1 : 0, c.kind ?? null, now, now] },
  { sql: 'INSERT INTO movement_sources (movement_id, raw_id) SELECT id, ? FROM movements WHERE raw_id = ?', params: [raw.id, raw.id] },
  historyStmt(raw.id, now, 'created', null, c.parserId ?? parsed.parserId ?? 'parser', 'system'), ...ruleStmts];
  for (const h of applied?.history ?? []) stmts.push(historyStmt(raw.id, now, h.field, h.old_value, h.new_value, 'rule'));
  for (const tag of applied?.addTags ?? []) {
    stmts.push({ sql: 'INSERT OR IGNORE INTO tags (name) VALUES (?)', params: [tag] },
      { sql: 'INSERT OR IGNORE INTO movement_tags (movement_id, tag_id) SELECT mv.id, t.id FROM movements mv, tags t WHERE mv.raw_id = ? AND t.name = ?', params: [raw.id, tag] });
  }
  if (reasons.length) stmts.push({ sql: 'INSERT INTO review_items (movement_id, reasons_json, opened_at) SELECT id, ?, ? FROM movements WHERE raw_id = ?', params: [JSON.stringify(reasons), now, raw.id] });
  // Retiro de cajero = transferencia a la cuenta Efectivo (pata de entrada) si existe una sola.
  if (c.kind === 'RETIRO_ATM') {
    const cash = accounts.filter((a) => a.kind === 'cash');
    if (cash.length === 1) {
      const gid = `tg_raw${raw.id}`;
      stmts.push({ sql: 'UPDATE movements SET transfer_group_id = ? WHERE raw_id = ?', params: [gid, raw.id] },
        { sql: `INSERT INTO movements (kind, status, account_id, direction, amount_cents, occurred_at, captured_at, date_confidence, source, transfer_group_id, created_at, updated_at)
          VALUES ('transfer', ?, ?, 'in', ?, ?, ?, ?, 'system', ?, ?, ?)`, params: [status === 'review' ? 'review' : status, cash[0].id, c.amountCents, c.occurredAt, raw.post_time, c.dateConfidence || 'high', gid, now, now] });
    }
  }
  return done('parsed', stmts);
}

/**
 * @param {{db:object, now?:number, limit?:number, parseRaw?:Function, isSensitive?:Function}} p
 * `parseRaw`/`isSensitive` son inyectables; por omisión se usa parsers/registry.js.
 */
export async function processPending({ db, now = Date.now(), limit = 100, parseRaw, isSensitive } = {}) {
  if (running) return { skipped: true, reason: 'locked' };
  running = true;
  let locked = false;
  try {
    locked = await acquireLock(db, now);
    if (!locked) return { skipped: true, reason: 'locked' };
    if (!parseRaw || !isSensitive) {
      const reg = await import('../parsers/registry.js');
      parseRaw ||= reg.parseRaw; isSensitive ||= reg.isSensitive;
    }
    const raws = await rowsOf(db, 'SELECT * FROM raw_notifications WHERE processed_at IS NULL ORDER BY post_time, id LIMIT ?', [limit]);
    const result = { processed: 0, parsed: 0, ignored: 0, failed: 0, errors: [] };
    if (!raws.length) return result;
    const accounts = await rowsOf(db, 'SELECT * FROM accounts WHERE archived = 0');
    const aliases = await rowsOf(db, 'SELECT * FROM account_aliases');
    const rules = await rowsOf(db, 'SELECT * FROM rules WHERE enabled = 1');
    const ctx = { db, now, parseRaw, isSensitive, accounts, aliases, rules };
    for (const raw of raws) {
      try { const st = await processOne(ctx, raw); result.processed++; result[st]++; }
      catch (e) { result.errors.push({ rawId: raw.id, message: String(e?.message ?? e) }); } // queda sin procesar: se reintenta
    }
    if (result.parsed) result.reconciled = await reconcileRecent({ db, now });
    return result;
  } finally {
    if (locked) await releaseLock(db, now);
    running = false;
  }
}

const PATCH_COLS = new Set(['kind', 'status', 'transfer_group_id', 'income_type', 'category_id', 'refund_of']);
/** Reversos → devoluciones → transferencias/pagos de TDC sobre movimientos recientes. Idempotente. */
export async function reconcileRecent({ db, now = Date.now(), lookbackDays = 4 }) {
  const rows = await rowsOf(db, 'SELECT * FROM movements WHERE occurred_at >= ? ORDER BY occurred_at, id', [now - lookbackDays * 86400000]);
  const accounts = await rowsOf(db, 'SELECT * FROM accounts');
  let list = rows.map((r) => ({ ...r }));
  const stmts = [];
  const apply = (patches) => {
    for (const p of patches) {
      const m = list.find((x) => x.id === p.id);
      const sets = Object.entries(p.changes).filter(([k, v]) => PATCH_COLS.has(k) && (m[k] ?? null) !== v);
      if (!sets.length) continue;
      stmts.push({ sql: `UPDATE movements SET ${sets.map(([k]) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, params: [...sets.map(([, v]) => v), now, p.id] });
      for (const [k, v] of sets) stmts.push({ sql: 'INSERT INTO movement_history (movement_id, ts, field, old_value, new_value, actor) VALUES (?,?,?,?,?,?)', params: [p.id, now, k, m[k] == null ? null : String(m[k]), v == null ? null : String(v), 'system'] });
      Object.assign(m, Object.fromEntries(sets));
    }
  };
  apply(detectReversals(list));
  apply(linkRefunds(list));
  apply(pairTransfers(list, accounts).patches);
  if (stmts.length) await db.transaction(stmts);
  return stmts.filter((s) => s.sql.startsWith('UPDATE')).length;
}
