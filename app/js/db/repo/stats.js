// Agregados para las vistas. Todo en centavos; rangos semiabiertos [from, to) en epoch ms.
// Semántica contable de schema.md: gasto = expense − refund (confirmed/pending, sin is_saving),
// por categoría respetando splits; ingreso = income salary|other; ahorro = transfers is_saving (una pata por grupo).
import { dayKey, localToEpoch, monthOf, monthRange, nextDayStart, startOfDay } from './dates.js';
import { requireInt } from './sql.js';

const COUNT = "m.status IN ('confirmed','pending')";
const SPEND_KIND = "m.kind IN ('expense','refund') AND m.is_saving = 0";
const SIGN = "CASE WHEN m.kind = 'refund' THEN -1 ELSE 1 END";
const MAX_SCAN_ROWS = 50000;
const PAGE = 2000;

function checkRange({ from, to }) {
  requireInt(from, 'from');
  requireInt(to, 'to');
  if (to < from) throw new RangeError('to < from');
}

/** Gasto firmado por categoría: cada gasto cuenta una vez (partes si has_splits, si no su categoría). */
const SPEND_BY_CATEGORY_SQL = `
  SELECT category_id, SUM(cents) AS cents FROM (
    SELECT m.category_id AS category_id, ${SIGN} * m.amount_cents AS cents
    FROM movements m
    WHERE ${COUNT} AND ${SPEND_KIND} AND m.occurred_at >= ? AND m.occurred_at < ?
      AND (m.has_splits = 0 OR NOT EXISTS (SELECT 1 FROM movement_splits s0 WHERE s0.movement_id = m.id))
    UNION ALL
    SELECT s.category_id AS category_id, ${SIGN} * s.amount_cents AS cents
    FROM movement_splits s JOIN movements m ON m.id = s.movement_id
    WHERE ${COUNT} AND ${SPEND_KIND} AND m.occurred_at >= ? AND m.occurred_at < ? AND m.has_splits = 1
  ) GROUP BY category_id`;

const spendStatement = (from, to) => ({ sql: SPEND_BY_CATEGORY_SQL, params: [from, to, from, to] });

// Ingreso real: salary|other que cuentan; el abono sin clasificar se muestra aunque esté en `review` (semantics.js).
const INCOME_SQL = `
  SELECT
    COALESCE(SUM(CASE WHEN m.kind = 'income' AND m.income_type IN ('salary','other') AND ${COUNT} THEN m.amount_cents END), 0) AS income_cents,
    COALESCE(SUM(CASE WHEN m.kind = 'income' AND m.income_type = 'unclassified' THEN m.amount_cents END), 0) AS unclassified_income_cents
  FROM movements m WHERE m.status != 'reversed' AND m.occurred_at >= ? AND m.occurred_at < ?`;

const SAVED_GROUPED_SQL = `
  SELECT SUM(CASE WHEN m.direction = 'in' THEN m.amount_cents ELSE 0 END) AS in_c,
         SUM(CASE WHEN m.direction = 'out' THEN m.amount_cents ELSE 0 END) AS out_c
  FROM movements m
  WHERE ${COUNT} AND m.is_saving = 1 AND m.kind = 'transfer' AND m.transfer_group_id IS NOT NULL
    AND m.occurred_at >= ? AND m.occurred_at < ?
  GROUP BY m.transfer_group_id LIMIT 5000`;
const SAVED_UNGROUPED_SQL = `
  SELECT COALESCE(SUM(m.amount_cents), 0) AS c FROM movements m
  WHERE ${COUNT} AND m.is_saving = 1 AND m.kind = 'transfer' AND m.transfer_group_id IS NULL AND m.direction = 'out'
    AND m.occurred_at >= ? AND m.occurred_at < ?`;
const CATEGORY_NAMES_SQL = 'SELECT id, name, icon, color_token FROM categories';

/**
 * Totales del rango. Invariante: Σ by_category[].spend_cents + uncategorized_cents === spend_cents.
 * @returns {{spend_cents, income_cents, unclassified_income_cents, saved_cents, uncategorized_cents,
 *   by_category: Array<{category_id, name, icon, color_token, spend_cents}>}} by_category ordenado por gasto desc
 */
export async function monthTotals(db, { from, to }) {
  checkRange({ from, to });
  const [byCat, income, savedG, savedU, names] = (
    await db.queryBatch([
      spendStatement(from, to),
      { sql: INCOME_SQL, params: [from, to] },
      { sql: SAVED_GROUPED_SQL, params: [from, to] },
      { sql: SAVED_UNGROUPED_SQL, params: [from, to] },
      { sql: CATEGORY_NAMES_SQL, params: [] },
    ])
  ).map((r) => r.rows);
  const nameOf = new Map(names.map((c) => [c.id, c]));
  let uncategorized = 0;
  let spend = 0;
  const by_category = [];
  for (const r of byCat) {
    spend += r.cents;
    if (r.category_id == null) uncategorized += r.cents;
    else {
      const c = nameOf.get(r.category_id);
      by_category.push({
        category_id: r.category_id, name: c?.name ?? null, icon: c?.icon ?? null, color_token: c?.color_token ?? null,
        spend_cents: r.cents,
      });
    }
  }
  by_category.sort((a, b) => b.spend_cents - a.spend_cents || a.category_id - b.category_id);
  const saved = savedG.reduce((s, g) => s + (g.in_c > 0 ? g.in_c : g.out_c), 0) + savedU[0].c;
  return {
    from, to, spend_cents: spend, uncategorized_cents: uncategorized, by_category,
    income_cents: income[0].income_cents, unclassified_income_cents: income[0].unclassified_income_cents,
    saved_cents: saved,
  };
}

/** Comercios con más gasto del rango: [{merchant, spend_cents, count}], limit 1..50 (def. 10). */
export async function topMerchants(db, { from, to, limit = 10 }) {
  checkRange({ from, to });
  return db.query(
    `SELECT COALESCE(m.merchant_norm, m.merchant_raw) AS merchant,
            SUM(${SIGN} * m.amount_cents) AS spend_cents, COUNT(*) AS count
     FROM movements m
     WHERE ${COUNT} AND ${SPEND_KIND} AND m.occurred_at >= ? AND m.occurred_at < ?
       AND COALESCE(m.merchant_norm, m.merchant_raw) IS NOT NULL
     GROUP BY COALESCE(m.merchant_norm, m.merchant_raw)
     HAVING SUM(${SIGN} * m.amount_cents) > 0
     ORDER BY spend_cents DESC, merchant LIMIT ?`,
    [from, to, Math.min(Math.max(limit, 1), 50)],
  );
}

/**
 * Gasto por día local: [{date:'YYYY-MM-DD', day_start, spend_cents}] ascendente. `fill` (def. true) incluye
 * días sin gasto. Los días se calculan en JS (zona local); se leen filas paginadas con tope de 50 000.
 */
export async function spendByDay(db, { from, to, fill = true }) {
  checkRange({ from, to });
  const totals = new Map();
  let truncated = false;
  for (let offset = 0; ; offset += PAGE) {
    if (offset >= MAX_SCAN_ROWS) {
      truncated = true;
      break;
    }
    const rows = await db.query(
      `SELECT m.occurred_at AS at, ${SIGN} * m.amount_cents AS cents FROM movements m
       WHERE ${COUNT} AND ${SPEND_KIND} AND m.occurred_at >= ? AND m.occurred_at < ?
       ORDER BY m.occurred_at, m.id LIMIT ? OFFSET ?`,
      [from, to, PAGE, offset],
    );
    for (const r of rows) {
      const k = dayKey(r.at);
      totals.set(k, (totals.get(k) ?? 0) + r.cents);
    }
    if (rows.length < PAGE) break;
  }
  const out = [];
  if (fill) {
    for (let t = startOfDay(from); t < to; t = nextDayStart(t)) {
      const k = dayKey(t);
      out.push({ date: k, day_start: t, spend_cents: totals.get(k) ?? 0 });
    }
  } else {
    for (const [k, v] of [...totals].sort()) {
      const [y, mo, d] = k.split('-').map(Number);
      out.push({ date: k, day_start: localToEpoch(y, mo, d), spend_cents: v });
    }
  }
  return Object.assign(out, { truncated });
}

/**
 * Gasto e ingreso de los últimos `months` meses calendario locales (incluye el mes de `now`), ascendente.
 * months 1..60. [{year, month, start, end, spend_cents, income_cents}]
 */
export async function monthlyTrend(db, months, now = Date.now()) {
  requireInt(months, 'months', { min: 1 });
  const n = Math.min(months, 60);
  const { year, month } = monthOf(now);
  const ranges = [];
  for (let i = n - 1; i >= 0; i--) {
    const t = year * 12 + (month - 1) - i;
    ranges.push({ year: Math.floor(t / 12), month: (t % 12) + 1 });
  }
  const withRange = ranges.map((r) => ({ ...r, ...monthRange(r.year, r.month) }));
  const stmts = withRange.flatMap((r) => [
    {
      sql: `SELECT COALESCE(SUM(${SIGN} * m.amount_cents), 0) AS c FROM movements m
            WHERE ${COUNT} AND ${SPEND_KIND} AND m.occurred_at >= ? AND m.occurred_at < ?`,
      params: [r.start, r.end],
    },
    { sql: INCOME_SQL, params: [r.start, r.end] },
  ]);
  const res = (await db.queryBatch(stmts)).map((r) => r.rows);
  return withRange.map((r, i) => ({
    ...r, spend_cents: res[i * 2][0].c, income_cents: res[i * 2 + 1][0].income_cents,
  }));
}
