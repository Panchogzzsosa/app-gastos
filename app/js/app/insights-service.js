// Servicio de "Más inteligencia": metas, deudas, patrimonio, reportes, proyección y asistente local.
// Combina repos + ledger y devuelve objetos planos para las vistas insights-*. Solo lectura sobre movimientos:
// nada de aquí crea movimientos; los intereses de la cuenta de ahorro son PROYECCIÓN, nunca un movimiento.
import * as repo from '../db/repo/index.js';
import { estimateCompletion, goalProgress, monthsUntil, suggestedContribution } from '../ledger/goals.js';
import { compareStrategies, minimumOnlyCost, monthlyMinimum } from '../ledger/debts.js';
import { forecastBalance } from '../ledger/forecast.js';
import { detectAnomalies } from '../ledger/anomalies.js';
import { answerQuestion, SUGGESTIONS } from '../ledger/assistant.js';
import { cutDates, dueDateAfterCut, installmentSchedule } from '../ledger/cards.js';
import { addLocalDays, addMonths, addMonthsYM, dateInMonth, localParts, startOfLocalDay, DAY_MS } from '../ledger/time.js';
import { formatMXN } from '../core/money.js';
import { ACCOUNT_KIND_LABEL } from './lib.js';

/** Tasa anual de la cuenta de interés (15 %). Se puede cambiar con el ajuste `savings_apr` (0..1). */
export const DEFAULT_SAVINGS_APR = 0.15;
const LIQUID = new Set(['cash', 'debit', 'checking']);
const MONTH_NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTH_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const COUNTED = "m.status IN ('confirmed','pending')";
const FAR_FUTURE = Number.MAX_SAFE_INTEGER;
const PAGE = 1000;

export const monthName = (m) => MONTH_NAMES[m - 1];
export const monthShort = (m) => MONTH_SHORT[m - 1];
export const monthTitle = (y, m) => `${MONTH_NAMES[m - 1][0].toUpperCase()}${MONTH_NAMES[m - 1].slice(1)} ${y}`;

const need = (cond, message) => { if (!cond) throw new RangeError(message); };
const isInt = (v) => Number.isSafeInteger(v);
const sum = (xs, f = (x) => x) => xs.reduce((s, x) => s + f(x), 0);

// ---------- proyecciones puras (exportadas: las vistas y las pruebas las usan) ----------

/**
 * Proyección mes a mes de un ahorro con aportes mensuales al final de cada mes y interés anual/12
 * (misma convención que ledger/goals.js). Es una PROYECCIÓN: `projection: true`, nunca movimientos.
 */
export function projectSavings({ startCents = 0, monthlyCents = 0, annualRate = 0, months = 12, now = null, targetCents = null }) {
  need(isInt(startCents) && isInt(monthlyCents) && monthlyCents >= 0, 'Los montos deben ser enteros en centavos.');
  need(isInt(months) && months >= 1 && months <= 600, 'Los meses deben estar entre 1 y 600.');
  const r = annualRate > 0 ? annualRate / 12 : 0;
  let bal = startCents, interest = 0, contributed = 0, reachedAt = null;
  const points = [{ month: 0, date: now, balanceCents: bal, contributedCents: 0, interestCents: 0 }];
  for (let m = 1; m <= months; m++) {
    const i = Math.round(bal * r);
    bal += i + monthlyCents; interest += i; contributed += monthlyCents;
    if (targetCents != null && reachedAt == null && bal >= targetCents) reachedAt = m;
    points.push({ month: m, date: now == null ? null : addMonths(now, m), balanceCents: bal, contributedCents: contributed, interestCents: interest });
  }
  return { projection: true, annualRate, startCents, monthlyCents, months, finalCents: bal, contributedCents: contributed, interestCents: interest, reachedAtMonth: reachedAt, points };
}

/** Lo que sigue en una meta: avance, aporte sugerido (con y sin interés) y fecha estimada con un aporte dado. */
export function goalOutlook({ targetCents, savedCents, targetDate = null, monthlyCents = null, annualRate = DEFAULT_SAVINGS_APR, now }) {
  const done = savedCents >= targetCents;
  const progress = goalProgress({ targetCents, currentCents: savedCents });
  const out = { ...progress, done, overdue: false, monthsLeft: null, suggestedCents: null, suggestedWithInterestCents: null, estimate: null, estimateWithInterest: null };
  if (done) return out;
  if (targetDate != null) {
    if (targetDate <= now) out.overdue = true;
    else {
      out.monthsLeft = monthsUntil(now, targetDate);
      out.suggestedCents = suggestedContribution({ targetCents, currentCents: savedCents, months: out.monthsLeft });
      out.suggestedWithInterestCents = suggestedContribution({ targetCents, currentCents: savedCents, months: out.monthsLeft, annualRate });
    }
  }
  if (monthlyCents != null && monthlyCents >= 0) {
    out.estimate = estimateCompletion({ targetCents, currentCents: savedCents, monthlyCents, annualRate: 0, now });
    out.estimateWithInterest = annualRate > 0 ? estimateCompletion({ targetCents, currentCents: savedCents, monthlyCents, annualRate, now }) : null;
  }
  return out;
}

/** Fila de deuda de la base → entrada de ledger/debts.js. Sin mínimo declarado se usa la fórmula por omisión del ledger. */
export const toLedgerDebt = (d) => ({
  id: d.id, name: d.name, balanceCents: d.balance_cents, aprAnnual: d.apr_bps / 10000,
  ...(d.min_payment_cents > 0 ? { minPaymentCents: d.min_payment_cents } : {}),
});
const interestOf = (balance, apr) => Math.round((balance * apr) / 12);

// ---------- servicio ----------

export function createInsightsService(db, { clock = () => Date.now() } = {}) {
  const { dates } = repo;

  // ----- lecturas comunes -----
  const categoriesMap = async () => new Map((await repo.categories.listCategories(db, { includeArchived: true })).map((c) => [c.id, c]));
  const activeAccounts = () => repo.accounts.listAccounts(db);

  /** Movimientos de [start,end) con sus partes. `statuses` null = todos; paginado y con tope. */
  async function fetchMovements(range, { statuses = ['confirmed', 'pending'], cap = 8000 } = {}) {
    const rows = [];
    const where = statuses ? `AND m.status IN (${statuses.map(() => '?').join(',')})` : '';
    for (let offset = 0; offset < cap; offset += PAGE) {
      const page = await db.query(
        `SELECT m.* FROM movements m WHERE m.occurred_at >= ? AND m.occurred_at < ? ${where} ORDER BY m.occurred_at, m.id LIMIT ? OFFSET ?`,
        [range.start, range.end, ...(statuses ?? []), PAGE, offset],
      );
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    const splitIds = rows.filter((m) => m.has_splits).map((m) => m.id);
    const by = new Map();
    for (let i = 0; i < splitIds.length; i += 400) {
      const ids = splitIds.slice(i, i + 400);
      const parts = await db.query(`SELECT * FROM movement_splits WHERE movement_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`, ids);
      for (const p of parts) (by.get(p.movement_id) ?? by.set(p.movement_id, []).get(p.movement_id)).push(p);
    }
    return rows.map((m) => (m.has_splits ? { ...m, splits: by.get(m.id) ?? [] } : m));
  }

  async function savingsApr() {
    const v = await repo.settings.getSetting(db, 'savings_apr', DEFAULT_SAVINGS_APR);
    return typeof v === 'number' && v >= 0 && v <= 1 ? v : DEFAULT_SAVINGS_APR;
  }

  // ======================= METAS =======================
  async function paceOf(goalId, now) {
    const list = await repo.goals.listContributions(db, goalId, { limit: 500 });
    const since = now - 90 * DAY_MS;
    const net = sum(list.filter((c) => c.ts >= since && c.ts <= now), (c) => c.amount_cents);
    return net > 0 ? Math.round(net / 3) : null;
  }
  async function goalRow(g, now, annualRate) {
    const paceCents = await paceOf(g.id, now);
    const basis = paceCents;
    const o = goalOutlook({ targetCents: g.target_cents, savedCents: g.saved_cents, targetDate: g.target_date, monthlyCents: basis, annualRate, now });
    return {
      id: g.id, name: g.name, targetCents: g.target_cents, savedCents: g.saved_cents, targetDate: g.target_date, accountId: g.account_id, archived: !!g.archived,
      percent: o.percent, remainingCents: o.remainingCents, done: o.done, overdue: o.overdue, monthsLeft: o.monthsLeft,
      suggestedCents: o.suggestedCents, suggestedWithInterestCents: o.suggestedWithInterestCents,
      paceCents, estimate: o.estimate, estimateWithInterest: o.estimateWithInterest,
    };
  }

  /** Lista de metas con progreso + la proyección de la cuenta de interés (rotulada como proyección). */
  async function loadGoals({ now = clock(), includeArchived = false } = {}) {
    const annualRate = await savingsApr();
    const list = await repo.goals.listGoals(db, { includeArchived });
    const goals = [];
    for (const g of list) goals.push(await goalRow(g, now, annualRate));
    const accounts = await activeAccounts();
    const interestAccounts = accounts.filter((a) => a.kind === 'savings');
    const startCents = Math.max(0, sum(interestAccounts, (a) => a.balance_cents));
    const suggestedMonthlyCents = await recentSavingPace(now);
    return {
      now, annualRate, goals,
      totals: { savedCents: sum(goals.filter((g) => !g.archived), (g) => g.savedCents), targetCents: sum(goals.filter((g) => !g.archived), (g) => g.targetCents) },
      interest: {
        annualRate, accounts: interestAccounts.map((a) => ({ id: a.id, name: a.name, balanceCents: a.balance_cents, manual: !!a.manual_balance })),
        startCents, suggestedMonthlyCents, projection: projectSavings({ startCents, monthlyCents: suggestedMonthlyCents, annualRate, months: 12, now }),
      },
    };
  }
  /** Promedio mensual de lo apartado (transferencias marcadas como ahorro) en los 3 meses completos previos. */
  async function recentSavingPace(now) {
    const p = localParts(now);
    let total = 0;
    for (let i = 1; i <= 3; i++) {
      const t = addMonthsYM(p.y, p.m, -i);
      const r = dates.monthRange(t.y, t.m);
      total += (await repo.stats.monthTotals(db, { from: r.start, to: r.end })).saved_cents;
    }
    return Math.max(0, Math.round(total / 3));
  }

  async function loadGoal(id, { now = clock(), monthlyCents = null } = {}) {
    const g = await repo.goals.getGoal(db, id);
    if (!g) return null;
    const annualRate = await savingsApr();
    const row = await goalRow(g, now, annualRate);
    const contributions = (await repo.goals.listContributions(db, id, { limit: 100 })).map((c) => ({ id: c.id, amountCents: c.amount_cents, ts: c.ts }));
    const monthly = monthlyCents ?? row.paceCents ?? row.suggestedCents ?? 0;
    const sim = simulateGoal({ targetCents: g.target_cents, savedCents: g.saved_cents, targetDate: g.target_date, monthlyCents: monthly, annualRate, now });
    return { now, annualRate, goal: row, contributions, monthlyCents: monthly, monthlySource: monthlyCents != null ? 'manual' : row.paceCents != null ? 'pace' : row.suggestedCents != null ? 'suggested' : 'none', simulation: sim };
  }

  /** "¿Y si aporto X al mes?": estimado sin y con interés + serie para graficar. */
  function simulateGoal({ targetCents, savedCents = 0, targetDate = null, monthlyCents, annualRate = DEFAULT_SAVINGS_APR, now = clock() }) {
    need(isInt(targetCents) && targetCents > 0, 'La meta debe ser mayor a cero.');
    need(isInt(monthlyCents) && monthlyCents >= 0, 'El aporte mensual no puede ser negativo.');
    const o = goalOutlook({ targetCents, savedCents, targetDate, monthlyCents, annualRate, now });
    const horizon = Math.min(120, Math.max(12, (o.estimateWithInterest?.months ?? o.estimate?.months ?? 12) + 2));
    return {
      ...o, monthlyCents, annualRate,
      plain: projectSavings({ startCents: savedCents, monthlyCents, annualRate: 0, months: horizon, now, targetCents }),
      withInterest: projectSavings({ startCents: savedCents, monthlyCents, annualRate, months: horizon, now, targetCents }),
    };
  }

  const cleanGoalFields = (f) => {
    const name = String(f.name ?? '').trim();
    need(name.length > 0, 'Ponle un nombre a la meta.');
    need(isInt(f.targetCents) && f.targetCents > 0, 'La meta debe ser mayor a cero.');
    return { name: name.slice(0, 80), target_cents: f.targetCents, target_date: f.targetDate ?? null, account_id: f.accountId ?? null };
  };
  /** Crea (sin `id`) o edita una meta. */
  async function saveGoal(f, { now = clock() } = {}) {
    const fields = cleanGoalFields(f);
    if (f.id != null) return repo.goals.updateGoal(db, f.id, fields);
    return repo.goals.createGoal(db, fields, { now });
  }
  const archiveGoal = (id, archived = true) => repo.goals.archiveGoal(db, id, archived);
  const deleteGoal = (id) => repo.goals.deleteGoal(db, id);
  /** Aporte (positivo) o retiro (negativo) a la meta. Es un registro de la meta; no crea un movimiento bancario. */
  async function contributeToGoal(id, { amountCents, ts = clock() }) {
    need(isInt(amountCents) && amountCents !== 0, 'Escribe un monto distinto de cero.');
    return repo.goals.contribute(db, id, { amount_cents: amountCents, ts });
  }
  const projectInterest = ({ monthlyCents, months = 12, startCents = 0, now = clock() }) =>
    savingsApr().then((annualRate) => projectSavings({ startCents, monthlyCents, annualRate, months, now }));

  // ======================= DEUDAS =======================
  const nextDueAt = (dueDay, now) => {
    if (!dueDay) return null;
    const today = startOfLocalDay(now), p = localParts(now);
    const here = dateInMonth(p.y, p.m, dueDay);
    if (here >= today) return here;
    const n = addMonthsYM(p.y, p.m, 1);
    return dateInMonth(n.y, n.m, dueDay);
  };
  function debtRow(d, now) {
    const ld = toLedgerDebt(d);
    const interest = interestOf(d.balance_cents, ld.aprAnnual);
    const minOnly = d.balance_cents > 0 ? minimumOnlyCost(ld) : { neverPaidOff: false, months: 0, totalInterestCents: 0, totalPaidCents: 0 };
    return {
      id: d.id, name: d.name, balanceCents: d.balance_cents, aprBps: d.apr_bps, aprPercent: d.apr_bps / 100, minPaymentCents: d.min_payment_cents, dueDay: d.due_day,
      accountId: d.account_id, archived: !!d.archived, nextDueAt: nextDueAt(d.due_day, now),
      monthlyInterestCents: interest, firstMinimumCents: d.balance_cents > 0 ? monthlyMinimum(ld, d.balance_cents, interest) : 0,
      minimumOnly: { neverPaidOff: minOnly.neverPaidOff, months: minOnly.months, totalInterestCents: minOnly.totalInterestCents, totalPaidCents: minOnly.totalPaidCents,
        payoffDate: minOnly.neverPaidOff || minOnly.months == null ? null : addMonths(now, minOnly.months) },
    };
  }
  async function loadDebts({ now = clock(), includeArchived = false } = {}) {
    const list = await repo.debts.listDebts(db, { includeArchived });
    const debts = list.map((d) => debtRow(d, now));
    const live = debts.filter((d) => !d.archived && d.balanceCents > 0);
    return {
      now, debts,
      totals: { balanceCents: sum(live, (d) => d.balanceCents), minimumsCents: sum(live, (d) => d.firstMinimumCents), monthlyInterestCents: sum(live, (d) => d.monthlyInterestCents) },
      next: live.filter((d) => d.nextDueAt != null).sort((a, b) => a.nextDueAt - b.nextDueAt)[0] ?? null,
    };
  }
  /**
   * Avalancha vs bola de nieve con un presupuesto mensual total, y comparación con pagar solo el mínimo.
   * Sin `monthlyBudgetCents` usa la suma de mínimos (no hay "extra").
   */
  async function simulateDebts({ monthlyBudgetCents = null, now = clock() } = {}) {
    const rows = (await repo.debts.listDebts(db)).filter((d) => d.balance_cents > 0);
    const empty = { now, empty: true, debts: [], monthlyBudgetCents: monthlyBudgetCents ?? 0, minimumsCents: 0, feasible: true };
    if (!rows.length) return empty;
    const lds = rows.map(toLedgerDebt);
    const minimums = sum(lds, (d) => monthlyMinimum(d, d.balanceCents, interestOf(d.balanceCents, d.aprAnnual)));
    const budget = monthlyBudgetCents ?? minimums;
    need(isInt(budget) && budget > 0, 'El presupuesto mensual debe ser mayor a cero.');
    const name = new Map(rows.map((d) => [d.id, d.name]));
    const minOnly = lds.map((d) => minimumOnlyCost(d));
    const minimumOnly = {
      neverPaidOff: minOnly.some((m) => m.neverPaidOff),
      totalInterestCents: minOnly.some((m) => m.neverPaidOff) ? null : sum(minOnly, (m) => m.totalInterestCents),
      months: minOnly.some((m) => m.neverPaidOff) ? null : Math.max(...minOnly.map((m) => m.months)),
    };
    minimumOnly.payoffDate = minimumOnly.months == null ? null : addMonths(now, minimumOnly.months);
    const base = { now, empty: false, monthlyBudgetCents: budget, minimumsCents: minimums, extraCents: Math.max(0, budget - minimums), minimumOnly };
    const cmp = compareStrategies({ debts: lds, monthlyBudgetCents: budget });
    if (!cmp.avalanche.feasible && cmp.avalanche.reason === 'budget_below_minimums') {
      return { ...base, feasible: false, reason: 'budget_below_minimums', minimumsCents: cmp.avalanche.minimumsCents };
    }
    const shape = (s) => ({
      feasible: s.feasible, months: s.months, payoffDate: s.months == null ? null : addMonths(now, s.months),
      totalInterestCents: s.totalInterestCents, totalPaidCents: s.totalPaidCents, remainingCents: s.remainingCents,
      order: s.order.map((id, i) => ({ id, name: name.get(id), position: i + 1, paidOffMonth: s.paidOffAt[id] ?? null, paidOffDate: s.paidOffAt[id] ? addMonths(now, s.paidOffAt[id]) : null })),
    });
    const av = shape(cmp.avalanche), sb = shape(cmp.snowball);
    return {
      ...base, feasible: av.feasible && sb.feasible, reason: av.feasible && sb.feasible ? null : 'never_paid_off',
      avalanche: av, snowball: sb, interestSavedByAvalancheCents: cmp.interestSavedByAvalancheCents,
      savedVsMinimumCents: av.feasible && minimumOnly.totalInterestCents != null ? minimumOnly.totalInterestCents - av.totalInterestCents : null,
    };
  }
  const cleanDebt = (f, partial = false) => {
    const out = {};
    if (!partial || f.name !== undefined) { const name = String(f.name ?? '').trim(); need(name.length > 0, 'Ponle un nombre a la deuda.'); out.name = name.slice(0, 80); }
    if (!partial || f.balanceCents !== undefined) { need(isInt(f.balanceCents) && f.balanceCents >= 0, 'El saldo debe ser cero o mayor.'); out.balance_cents = f.balanceCents; }
    if (f.aprPercent !== undefined) { need(Number.isFinite(f.aprPercent) && f.aprPercent >= 0 && f.aprPercent <= 1000, 'La tasa anual debe estar entre 0 % y 1000 %.'); out.apr_bps = Math.round(f.aprPercent * 100); }
    if (f.minPaymentCents !== undefined) { need(isInt(f.minPaymentCents) && f.minPaymentCents >= 0, 'El pago mínimo no puede ser negativo.'); out.min_payment_cents = f.minPaymentCents; }
    if (f.dueDay !== undefined) { need(f.dueDay == null || (Number.isInteger(f.dueDay) && f.dueDay >= 1 && f.dueDay <= 31), 'El día de pago debe estar entre 1 y 31.'); out.due_day = f.dueDay; }
    if (f.accountId !== undefined) out.account_id = f.accountId;
    return out;
  };
  /** Crea (sin `id`) o edita una deuda/préstamo. aprPercent = tasa anual en % (45 = 45 %). */
  async function saveDebt(f, { now = clock() } = {}) {
    if (f.id != null) return repo.debts.updateDebt(db, f.id, cleanDebt(f, true));
    return repo.debts.createDebt(db, cleanDebt(f), { now });
  }
  const archiveDebt = (id, archived = true) => repo.debts.archiveDebt(db, id, archived);
  const deleteDebt = (id) => repo.debts.deleteDebt(db, id);

  // ======================= PATRIMONIO =======================
  /** Saldo por cuenta activa en cada fin de mes (el último punto = hoy, sin tope de fecha). */
  async function accountsNetHistory(accounts, now, months) {
    const cur = dates.monthOf(now);
    const bounds = [];
    for (let i = months - 1; i >= 0; i--) {
      const t = addMonthsYM(cur.year, cur.month, -i);
      bounds.push({ year: t.y, month: t.m, end: i === 0 ? FAR_FUTURE : dates.monthRange(t.y, t.m).end });
    }
    const stmts = bounds.map((b) => ({
      sql: `SELECT m.account_id AS account_id, SUM(CASE WHEN m.direction = 'in' THEN m.amount_cents ELSE -m.amount_cents END) AS net
            FROM movements m JOIN accounts a ON a.id = m.account_id
            WHERE a.archived = 0 AND ${COUNTED} AND m.occurred_at >= a.opening_date AND m.occurred_at < ? GROUP BY m.account_id`,
      params: [b.end],
    }));
    const res = (await db.queryBatch(stmts)).map((r) => r.rows);
    return bounds.map((b, i) => {
      const net = new Map(res[i].map((r) => [r.account_id, r.net]));
      const included = accounts.filter((a) => a.opening_date < b.end);
      return { year: b.year, month: b.month, label: `${monthShort(b.month)} ${String(b.year).slice(2)}`, accountCount: included.length,
        netCents: sum(included, (a) => a.opening_balance_cents + (net.get(a.id) ?? 0)) };
    });
  }
  /**
   * Patrimonio neto = Σ saldos de cuentas activas (las tarjetas pesan negativo) − deudas registradas.
   * Una deuda ligada a una cuenta de crédito activa es esa misma deuda (no se cuenta dos veces).
   * El histórico se reconstruye de los movimientos y solo incluye cuentas; las deudas registradas aparte
   * solo se conocen hoy.
   */
  async function loadNetWorth({ now = clock(), months = 12 } = {}) {
    need(Number.isInteger(months) && months >= 1 && months <= 60, 'El histórico debe ser de 1 a 60 meses.');
    const [accounts, debts, adj] = await Promise.all([
      activeAccounts(),
      repo.debts.listDebts(db),
      db.query(`SELECT m.account_id AS account_id, MAX(m.occurred_at) AS last_at FROM movements m WHERE m.kind = 'adjustment' AND ${COUNTED} GROUP BY m.account_id`),
    ]);
    const lastAdj = new Map(adj.map((r) => [r.account_id, r.last_at]));
    const creditIds = new Set(accounts.filter((a) => a.kind === 'credit').map((a) => a.id));
    const rows = accounts.map((a) => ({
      id: a.id, name: a.name, kind: a.kind, kindLabel: ACCOUNT_KIND_LABEL[a.kind] ?? a.kind, last4: a.last4, balanceCents: a.balance_cents,
      manual: !!a.manual_balance, lastReconciledAt: a.manual_balance ? lastAdj.get(a.id) ?? null : null,
    }));
    const debtRows = debts.filter((d) => d.balance_cents > 0).map((d) => ({
      id: d.id, name: d.name, balanceCents: d.balance_cents, linkedAccountId: d.account_id,
      counted: !(d.account_id != null && creditIds.has(d.account_id)),
    }));
    const accountsNetCents = sum(rows, (r) => r.balanceCents);
    const countedDebtsCents = sum(debtRows.filter((d) => d.counted), (d) => d.balanceCents);
    const assetsCents = sum(rows.filter((r) => r.kind !== 'credit'), (r) => r.balanceCents) + sum(rows.filter((r) => r.kind === 'credit' && r.balanceCents > 0), (r) => r.balanceCents);
    const cardDebtCents = sum(rows.filter((r) => r.kind === 'credit' && r.balanceCents < 0), (r) => -r.balanceCents);
    const liabilitiesCents = cardDebtCents + countedDebtsCents;
    const history = await accountsNetHistory(accounts, now, months);
    const prev = history.length >= 2 ? history[history.length - 2] : null;
    return {
      now, netCents: accountsNetCents - countedDebtsCents, assetsCents, liabilitiesCents, cardDebtCents, debtsCents: countedDebtsCents,
      accounts: rows, debts: debtRows, history,
      changeVsPrevMonthCents: prev ? accountsNetCents - prev.netCents : null,
      historyNote: 'El histórico se reconstruye con tus movimientos e incluye cuentas y tarjetas; las deudas registradas aparte solo se conocen hoy.',
    };
  }

  // ======================= REPORTES =======================
  const periodRange = ({ year, month }) => (month
    ? dates.monthRange(year, month)
    : { start: dates.monthRange(year, 1).start, end: dates.monthRange(year + 1, 1).start });
  const previousOf = ({ year, month }) => {
    if (!month) return { year: year - 1, month: null };
    const t = addMonthsYM(year, month, -1);
    return { year: t.y, month: t.m };
  };
  const periodLabel = ({ year, month }) => (month ? monthTitle(year, month) : `Año ${year}`);

  async function categoryRows(totals) {
    const rows = totals.by_category.map((c) => ({ categoryId: c.category_id, name: c.name ?? 'Sin nombre', colorToken: c.color_token ?? null, cents: c.spend_cents }));
    if (totals.uncategorized_cents) rows.push({ categoryId: null, name: 'Sin categoría', colorToken: null, cents: totals.uncategorized_cents });
    rows.sort((a, b) => b.cents - a.cents);
    const spend = totals.spend_cents;
    return rows.map((r) => ({ ...r, share: spend > 0 && r.cents > 0 ? r.cents / spend : null }));
  }

  /**
   * Reporte de un mes (`month` 1-12) o de un año completo (`month: null`).
   * Invariante: Σ categories[].cents === totals.spendCents (incluye "Sin categoría").
   */
  // month: undefined = mes en curso; null = año completo (no usar valor por defecto aquí: lo confundiría).
  async function loadReport({ year, month, now = clock() } = {}) {
    const cur = dates.monthOf(now);
    const sel = { year: year ?? cur.year, month: month === undefined ? cur.month : month };
    need(Number.isInteger(sel.year) && sel.year >= 2000 && sel.year <= 2100, 'Año inválido.');
    need(sel.month === null || (Number.isInteger(sel.month) && sel.month >= 1 && sel.month <= 12), 'Mes inválido.');
    const range = periodRange(sel);
    const prevSel = previousOf(sel), prevRange = periodRange(prevSel);
    const yoySel = sel.month ? { year: sel.year - 1, month: sel.month } : null;
    const [totals, prevTotals, yoyTotals, cats, merchants, first] = await Promise.all([
      repo.stats.monthTotals(db, { from: range.start, to: range.end }),
      repo.stats.monthTotals(db, { from: prevRange.start, to: prevRange.end }),
      yoySel ? repo.stats.monthTotals(db, { from: periodRange(yoySel).start, to: periodRange(yoySel).end }) : null,
      categoriesMap(),
      repo.stats.topMerchants(db, { from: range.start, to: range.end, limit: 12 }),
      db.query('SELECT MIN(occurred_at) AS t FROM movements'),
    ]);
    const categories = await categoryRows(totals);
    const prevByCat = new Map((await categoryRows(prevTotals)).map((r) => [r.categoryId, r.cents]));
    const yoyByCat = yoyTotals ? new Map((await categoryRows(yoyTotals)).map((r) => [r.categoryId, r.cents])) : null;

    const delta = (nowC, prevC) => ({ deltaCents: nowC - prevC, deltaPct: prevC > 0 ? Math.round(((nowC - prevC) / prevC) * 1000) / 10 : null });
    const compareTotals = (a, b) => ({
      spend: { currentCents: a.spend_cents, previousCents: b.spend_cents, ...delta(a.spend_cents, b.spend_cents) },
      income: { currentCents: a.income_cents, previousCents: b.income_cents, ...delta(a.income_cents, b.income_cents) },
      saved: { currentCents: a.saved_cents, previousCents: b.saved_cents, ...delta(a.saved_cents, b.saved_cents) },
    });
    const byCategory = (map) => [...new Set([...categories.map((c) => c.categoryId), ...map.keys()])].map((id) => {
      const c = categories.find((x) => x.categoryId === id);
      const nowC = c?.cents ?? 0, prevC = map.get(id) ?? 0;
      const name = c?.name ?? (id == null ? 'Sin categoría' : cats.get(id)?.name ?? 'Sin nombre');
      return { categoryId: id, name, currentCents: nowC, previousCents: prevC, ...delta(nowC, prevC) };
    }).sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents));

    const merchantRows = merchants.map((m) => ({ merchant: m.merchant, cents: m.spend_cents, count: m.count, share: totals.spend_cents > 0 ? m.spend_cents / totals.spend_cents : null }));
    const merchantsShown = sum(merchantRows, (m) => m.cents);

    // Tendencia/flujo: 12 meses terminando en el mes elegido (o los 12 del año).
    const endMonth = sel.month ?? 12;
    const trend = await repo.stats.monthlyTrend(db, 12, dates.monthRange(sel.year, endMonth).start + DAY_MS);
    const flowMonths = trend.map((t) => ({
      year: t.year, month: t.month, label: `${monthShort(t.month)} ${String(t.year).slice(2)}`,
      incomeCents: t.income_cents, spendCents: t.spend_cents, netCents: t.income_cents - t.spend_cents,
    }));
    const incomeC = totals.income_cents, spendC = totals.spend_cents, savedC = totals.saved_cents;
    const netC = incomeC - spendC;
    const lastThree = flowMonths.slice(-3);
    const capacity = Math.max(0, Math.round(sum(lastThree, (m) => m.netCents) / Math.max(1, lastThree.length)));

    const anomalyRange = { start: range.start - 180 * DAY_MS, end: range.end };
    const anomalyList = detectAnomalies({ movements: await fetchMovements(anomalyRange), range }).slice(0, 8)
      .map((a) => ({ ...a, categoryName: a.categoryId == null ? 'Sin categoría' : cats.get(a.categoryId)?.name ?? 'Sin nombre' }));
    const movMap = anomalyList.length ? new Map((await db.query(`SELECT id, merchant_norm, merchant_raw, occurred_at FROM movements WHERE id IN (${anomalyList.map(() => '?').join(',')})`, anomalyList.map((a) => a.movementId))).map((m) => [m.id, m])) : new Map();

    const minAt = first[0]?.t ?? now;
    const min = dates.monthOf(minAt);
    return {
      now, selection: sel, label: periodLabel(sel), range,
      bounds: { minYear: min.year, minMonth: min.month, maxYear: cur.year, maxMonth: cur.month },
      totals: { spendCents: spendC, incomeCents: incomeC, savedCents: savedC, unclassifiedIncomeCents: totals.unclassified_income_cents, uncategorizedCents: totals.uncategorized_cents },
      categories,
      merchants: { rows: merchantRows, otherCents: spendC - merchantsShown },
      comparison: {
        previous: { label: periodLabel(prevSel), totals: compareTotals(totals, prevTotals), categories: byCategory(prevByCat) },
        sameLastYear: yoySel ? { label: periodLabel(yoySel), totals: compareTotals(totals, yoyTotals), categories: byCategory(yoyByCat) } : null,
      },
      trend: { months: flowMonths },
      flow: { months: flowMonths, periodIncomeCents: incomeC, periodSpendCents: spendC, periodNetCents: netC, savingsRate: incomeC > 0 ? netC / incomeC : null, savingCapacityCents: capacity },
      distribution: {
        incomeCents: incomeC, spendCents: spendC, savedCents: savedC, remainderCents: incomeC - spendC - savedC,
        spendShare: incomeC > 0 ? spendC / incomeC : null, savedShare: incomeC > 0 ? savedC / incomeC : null,
      },
      anomalies: anomalyList.map((a) => {
        const m = movMap.get(a.movementId);
        return { ...a, merchant: m?.merchant_norm ?? m?.merchant_raw ?? null, occurredAt: m?.occurred_at ?? null };
      }),
    };
  }

  // ======================= PROYECCIÓN 30/60/90 =======================
  /**
   * Saldo disponible (efectivo + débito + cheques) hoy y proyectado a 30/60/90 días con lo que ya se sabe:
   * recurrentes, mensualidades MSI, pagos de tarjeta e ingresos recurrentes. NO incluye gasto variable.
   */
  async function loadForecast({ now = clock() } = {}) {
    const today = startOfLocalDay(now);
    const accounts = await activeAccounts();
    const liquid = accounts.filter((a) => LIQUID.has(a.kind));
    const startBalanceCents = sum(liquid, (a) => a.balance_cents);
    const to = addLocalDays(today, 95);
    const [commitments, plans, incomes] = await Promise.all([
      repo.commitments.buildCommitments(db, { from: today, to, now }),
      repo.installmentPlans.listPlans(db, { limit: 200 }),
      repo.recurring.listRecurring(db, { activeOnly: true, kind: 'income', limit: 100 }),
    ]);
    const recurring = commitments.filter((c) => c.kind === 'recurring').map((c) => ({
      merchantNorm: c.label, amountCents: c.amount_cents, period: 'yearly', nextAt: c.dueAt, accountId: c.accountId ?? null, active: true,
    }));
    const cardPayments = commitments.filter((c) => c.kind === 'card_payment').map((c) => ({ dueAt: Math.max(c.dueAt, today), amountCents: c.amount_cents, label: c.label }));
    // Compras con tarjeta aún sin facturar: se pagarán en la fecha límite del próximo estado (ya son deuda conocida).
    for (const a of accounts.filter((x) => x.kind === 'credit' && x.statement_day && x.payment_due_day && x.balance_cents < 0)) {
      const billed = sum(commitments.filter((c) => c.kind === 'card_payment' && c.sourceId === a.id), (c) => c.amount_cents);
      const msiPending = sum(plans.filter((p) => p.account_id === a.id), (p) => sum(installmentSchedule(p, a).filter((i) => i.cutDate > today), (i) => i.amountCents));
      const unbilled = -a.balance_cents - billed - msiPending;
      if (unbilled > 0) cardPayments.push({ dueAt: dueDateAfterCut(cutDates(a.statement_day, now).nextCut, a.payment_due_day), amountCents: unbilled, label: `Pago ${a.name} (compras sin facturar)` });
    }
    const recurringIncome = incomes.map((r) => ({ amountCents: r.amount_cents, nextAt: r.next_due, period: r.frequency, label: r.name }));
    const f = forecastBalance({ startBalanceCents, now, recurring, recurringIncome, cardPayments, plans, accounts });
    const horizons = f.horizons.map((h) => ({
      days: h.days, projectedCents: h.projectedCents, minBalanceCents: h.minBalanceCents, minAt: h.minAt, goesNegative: h.goesNegative,
      events: h.events.map((e) => ({ at: e.at, deltaCents: e.delta, label: e.label, kind: e.kind })),
    }));
    const last = horizons[horizons.length - 1];
    const series = [];
    for (let d = 0; d <= last.days; d++) {
      const limit = addLocalDays(today, d + 1);
      series.push({ day: d, at: addLocalDays(today, d), balanceCents: startBalanceCents + sum(last.events.filter((e) => e.at < limit), (e) => e.deltaCents) });
    }
    return {
      now, startBalanceCents, horizons, series, upcoming: last.events.slice(0, 20),
      accounts: liquid.map((a) => ({ id: a.id, name: a.name, balanceCents: a.balance_cents })),
      knownEventCount: last.events.length,
      caveats: [
        'Incluye recurrentes, mensualidades MSI, pagos de tarjeta (también lo que ya compraste y aún no se factura) e ingresos recurrentes que ya registraste.',
        'No incluye tu gasto del día a día (comida, transporte, compras): el saldo real puede quedar por debajo.',
      ],
    };
  }

  // ======================= ASISTENTE =======================
  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
  const EXTRA_SUGGESTIONS = ['¿Cuál es mi patrimonio?', '¿Cuánto debo en total?', '¿Cómo van mis metas?', '¿Cuánto tendré en 30 días?'];
  const ALL_SUGGESTIONS = [...SUGGESTIONS, ...EXTRA_SUGGESTIONS];
  const mxn = formatMXN;
  const dayText = (ts) => { const p = localParts(ts); return `${p.d} ${MONTH_SHORT[p.m - 1]} ${p.y}`; };

  async function extraIntent(question, now) {
    const t = norm(question);
    if (/\b(patrimonio|valor neto)\b/.test(t)) {
      const n = await loadNetWorth({ now, months: 2 });
      return {
        answer: `Tu patrimonio neto es ${mxn(n.netCents)}: ${mxn(n.assetsCents)} en cuentas menos ${mxn(n.liabilitiesCents)} de deudas y tarjetas.`,
        figures: { netCents: n.netCents, assetsCents: n.assetsCents, liabilitiesCents: n.liabilitiesCents }, queryUsed: { intent: 'net_worth', fn: 'loadNetWorth' }, sources: [{ provider: 'cuentas y deudas', rows: n.accounts.length + n.debts.length }],
      };
    }
    if (/\b(debo|deudas?|prestamos?)\b/.test(t)) {
      const d = await loadDebts({ now });
      const cards = (await activeAccounts()).filter((a) => a.kind === 'credit' && a.balance_cents < 0);
      const cardCents = sum(cards, (a) => -a.balance_cents);
      const live = d.debts.filter((x) => !x.archived && x.balanceCents > 0);
      return {
        answer: `Tus deudas registradas suman ${mxn(d.totals.balanceCents)} (${live.length}) y tus tarjetas de crédito ${mxn(cardCents)}. Pagos mínimos del mes: ${mxn(d.totals.minimumsCents)}.`,
        figures: { debtsCents: d.totals.balanceCents, cardsCents: cardCents, minimumsCents: d.totals.minimumsCents }, queryUsed: { intent: 'debts_total', fn: 'loadDebts' }, sources: [{ provider: 'deudas', rows: live.length }, { provider: 'cuentas de crédito', rows: cards.length }],
      };
    }
    if (/\bmetas?\b/.test(t) && !/(alcanzo|ahorrando|al mes)/.test(t)) {
      const g = await loadGoals({ now });
      const live = g.goals.filter((x) => !x.archived);
      if (!live.length) return { answer: 'Todavía no tienes metas de ahorro registradas.', figures: { count: 0 }, queryUsed: { intent: 'goals_progress', fn: 'loadGoals' }, sources: [{ provider: 'metas', rows: 0 }] };
      return {
        answer: `Llevas ${mxn(g.totals.savedCents)} de ${mxn(g.totals.targetCents)} en ${live.length} meta${live.length === 1 ? '' : 's'}: ${live.map((x) => `${x.name} ${Math.round(x.percent)} %`).join(', ')}.`,
        figures: { savedCents: g.totals.savedCents, targetCents: g.totals.targetCents, count: live.length }, queryUsed: { intent: 'goals_progress', fn: 'loadGoals' }, sources: [{ provider: 'metas', rows: live.length }],
      };
    }
    if (/(cuanto tendre|saldo.*(30|60|90) dias|proyeccion)/.test(t)) {
      const f = await loadForecast({ now });
      const pick = /\b60\b/.test(t) ? 1 : /\b90\b/.test(t) ? 2 : 0;
      const h = f.horizons[pick];
      return {
        answer: `Con lo que ya está registrado, en ${h.days} días tendrías unos ${mxn(h.projectedCents)} disponibles (hoy ${mxn(f.startBalanceCents)}). No incluye tu gasto diario.${h.goesNegative ? ' Ojo: el saldo baja de cero en algún punto.' : ''}`,
        figures: { days: h.days, projectedCents: h.projectedCents, startBalanceCents: f.startBalanceCents, minBalanceCents: h.minBalanceCents }, queryUsed: { intent: 'forecast', fn: 'forecastBalance' }, sources: [{ provider: 'cuentas líquidas', rows: f.accounts.length }, { provider: 'compromisos', rows: h.events.length }],
      };
    }
    return null;
  }

  /** Describe la consulta usada con palabras (para citarla en pantalla). */
  function citationLines(queryUsed, sources) {
    if (!queryUsed) return [];
    const lines = [`Intención: ${queryUsed.intent}`];
    if (queryUsed.fn) lines.push(`Cálculo: ${queryUsed.fn}`);
    if (queryUsed.range) lines.push(`Periodo: del ${dayText(queryUsed.range.start)} al ${dayText(queryUsed.range.end - 1)}`);
    for (const s of sources) lines.push(`Leí ${s.rows} ${s.provider}`);
    return lines;
  }

  /**
   * Responde con el motor local (ledger/assistant.js) leyendo la base. Nunca modifica datos.
   * @returns {{answer, figures, queryUsed, suggestions?, citation:Array, sources:Array, understood:boolean}}
   */
  async function ask(question, { now = clock() } = {}) {
    const text = String(question ?? '').trim().slice(0, 300);
    if (!text) return { answer: 'Escribe una pregunta o elige una sugerida.', figures: {}, queryUsed: null, suggestions: ALL_SUGGESTIONS, citation: [], sources: [], understood: false };
    const extra = await extraIntent(text, now);
    if (extra) return { ...extra, citation: citationLines(extra.queryUsed, extra.sources), understood: true };
    const sources = [];
    const settings = await repo.settings.getAllSettings(db);
    const out = await answerQuestion(text, {
      now,
      providers: {
        movements: async (range) => { const rows = await fetchMovements(range, { statuses: null }); sources.push({ provider: 'movimientos', rows: rows.length, range }); return rows; },
        categories: () => repo.categories.listCategories(db),
        settings: () => ({ capCents: settings.monthly_cap_cents, expectedIncomeCents: settings.expected_income_cents, savingsGoalCents: settings.savings_goal_cents }),
        accounts: () => activeAccounts(),
      },
    });
    const understood = out.queryUsed != null;
    return {
      ...out, suggestions: understood ? out.suggestions : ALL_SUGGESTIONS, sources,
      citation: citationLines(out.queryUsed, sources.length ? [{ provider: 'movimientos de la base de datos del teléfono', rows: sources.reduce((s, x) => s + x.rows, 0) }] : []),
      understood,
    };
  }

  return {
    mode: 'real', savingsApr, suggestions: () => ALL_SUGGESTIONS,
    // metas
    loadGoals, loadGoal, simulateGoal, saveGoal, archiveGoal, deleteGoal, contributeToGoal, projectInterest,
    // deudas
    loadDebts, simulateDebts, saveDebt, archiveDebt, deleteDebt,
    // patrimonio, reportes, proyección, asistente
    loadNetWorth, loadReport, loadForecast, ask,
    // para pruebas y vistas
    fetchMovements,
  };
}
