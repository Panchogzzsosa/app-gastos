// Compromisos próximos con la forma del contrato (schema.md, "F4 definitivo"):
// {kind:'recurring'|'installment'|'card_payment', dueAt, amount_cents, countsAgainstBudget, label, sourceId}
import { cardPaymentCommitments, cardSummary, cutDates } from '../../ledger/cards.js';
import { addLocalDays, startOfLocalDay } from '../../ledger/time.js';
import { listAccounts } from './accounts.js';
import { planSchedule } from './installmentPlans.js';
import { recurringOccurrences } from './recurring.js';

const PAGE = 1000;
const MAX_CARD_ROWS = 20000;

/** Todas las filas de una consulta paginada con tope (el puente corta a 2000 filas por consulta). */
async function paged(db, sql, params, cap) {
  const rows = [];
  for (let offset = 0; offset < cap; offset += PAGE) {
    const page = await db.query(`${sql} LIMIT ? OFFSET ?`, [...params, PAGE, offset]);
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

async function recurringCommitments(db, from, to) {
  const out = [];
  const rows = await paged(db, "SELECT * FROM recurring WHERE active = 1 AND kind != 'income' ORDER BY id", [], 5000);
  for (const r of rows) {
    for (const dueAt of recurringOccurrences(r, from, to)) {
      out.push({
        kind: 'recurring', dueAt, amount_cents: r.amount_cents, countsAgainstBudget: true,
        label: r.name, sourceId: r.id, accountId: r.account_id ?? null, categoryId: r.category_id ?? null,
        amountKind: r.amount_kind,
      });
    }
  }
  return out;
}

async function installmentCommitments(db, accounts, from, to, now) {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const plans = await paged(db, "SELECT * FROM installment_plans WHERE mode = 'monthly' ORDER BY id", [], 5000);
  const out = [];
  for (const p of plans) {
    const account = acc.get(p.account_id);
    // Misma convención que cards.applyInstallmentModes: la mensualidad pesa en el presupuesto en su corte.
    for (const i of planSchedule(p, account)) {
      if (i.cutDate <= now || i.cutDate < from || i.cutDate >= to) continue;
      out.push({
        kind: 'installment', dueAt: i.cutDate, amount_cents: i.amountCents, countsAgainstBudget: true,
        label: p.merchant ?? 'MSI', sourceId: p.id, accountId: p.account_id, n: i.n, months: p.months, dueDate: i.dueDate,
      });
    }
  }
  return out;
}

/** Movimientos de la tarjeta que necesita cardSummary, sin cargar todo el historial: un agregado hasta el corte + filas posteriores. */
async function cardMovements(db, account, now, cutEnd) {
  const agg = (
    await db.query(
      `SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_cents ELSE -amount_cents END), 0) AS net
       FROM movements WHERE account_id = ? AND status IN ('confirmed','pending') AND occurred_at >= ? AND occurred_at < ?`,
      [account.id, account.opening_date, cutEnd],
    )
  )[0].net;
  const rows = await paged(
    db,
    `SELECT id, account_id, kind, status, direction, amount_cents, occurred_at FROM movements
     WHERE account_id = ? AND status IN ('confirmed','pending') AND occurred_at >= ?
     ORDER BY occurred_at, id`,
    [account.id, Math.max(account.opening_date, cutEnd)],
    MAX_CARD_ROWS,
  );
  const base = agg === 0 ? [] : [{
    id: `agg_${account.id}`, account_id: account.id, kind: 'adjustment', status: 'confirmed',
    direction: agg > 0 ? 'in' : 'out', amount_cents: Math.abs(agg), occurred_at: Math.max(account.opening_date, cutEnd - 1),
  }];
  return [...base, ...rows];
}

async function cardCommitments(db, accounts, from, to, now) {
  const summaries = [];
  const labels = new Map();
  for (const account of accounts.filter((a) => a.kind === 'credit' && a.statement_day && a.payment_due_day)) {
    const { lastCut } = cutDates(account.statement_day, now);
    const cutEnd = addLocalDays(lastCut, 1); // igual que cards.cardSummary: el día del corte ya cuenta como cortado
    const plans = await paged(db, 'SELECT * FROM installment_plans WHERE account_id = ? ORDER BY id', [account.id], 5000);
    const movements = await cardMovements(db, account, now, cutEnd);
    const s = cardSummary({ account, movements, now, plans });
    summaries.push(s);
    labels.set(account.id, account.name);
  }
  // Pagos pendientes vencidos (anteriores a `from`) se conservan: siguen debiéndose.
  return cardPaymentCommitments(summaries, { start: from, end: to }).map((c) => ({
    ...c, label: `Pago ${labels.get(c.accountId)}`, sourceId: c.accountId,
  }));
}

/**
 * Compromisos futuros en [from, to), ordenados por fecha. Solo cuenta desde hoy (`now`): lo anterior
 * ya ocurrió o se marcó cobrado. Pagos de tarjeta vencidos y sin pagar se incluyen.
 * - recurring: recurrentes activos que no son ingreso (frecuencia y fin de mes en recurring.js).
 * - installment: mensualidades futuras de planes en modo `monthly` (en su corte; `dueDate` = fecha límite).
 * - card_payment: pago para no generar intereses por tarjeta; `countsAgainstBudget:false`.
 */
export async function buildCommitments(db, { from, to, now = Date.now() }) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to <= from) throw new RangeError('rango inválido');
  const lower = Math.max(from, startOfLocalDay(now));
  const accounts = await listAccounts(db);
  const [rec, inst, cards] = await Promise.all([
    recurringCommitments(db, lower, to),
    installmentCommitments(db, accounts, lower, to, now),
    cardCommitments(db, accounts, from, to, now),
  ]);
  return [...rec, ...inst, ...cards].sort((a, b) => a.dueAt - b.dueAt || a.kind.localeCompare(b.kind) || a.sourceId - b.sourceId);
}
