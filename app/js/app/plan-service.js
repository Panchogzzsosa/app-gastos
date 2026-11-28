// Servicio de planeación (F4): presupuestos por categoría, suscripciones y pagos recurrentes, calendario
// financiero y tarjetas de crédito con MSI. Combina repos + ledger y devuelve objetos planos para las vistas.
// Las vistas nunca tocan SQL. Todo el dinero va en centavos enteros; las fechas son epoch ms (zona America/Mexico_City).
import * as repo from '../db/repo/index.js';
import { formatMXN } from '../core/money.js';
import { budgetAlerts, budgetProgress, categoryFamily } from '../ledger/budgets.js';
import { cardSummary, cutDates, dueDateAfterCut } from '../ledger/cards.js';
import { detectRecurring } from '../ledger/recurring.js';
import {
  addLocalDays, addMonths, addMonthsYM, daysBetween, daysInMonth, dateInMonth, localMidnight, localParts, monthRange, startOfLocalDay,
} from '../ledger/time.js';
import { colorIndexOf, dayKey, merchantLabel } from './lib.js';

export const FREQUENCIES = {
  weekly: { label: 'Semanal', perYear: 52 },
  biweekly: { label: 'Quincenal', perYear: 26 },
  monthly: { label: 'Mensual', perYear: 12 },
  bimonthly: { label: 'Bimestral', perYear: 6 },
  yearly: { label: 'Anual', perYear: 1 },
};
export const RECURRING_KINDS = {
  subscription: 'Suscripción', bill: 'Recibo o servicio', other: 'Otro pago', income: 'Ingreso esperado',
};
export const EVENT_TYPE_LABEL = {
  recurring: 'Pago recurrente', subscription: 'Suscripción', bill: 'Recibo o servicio', installment: 'Mensualidad MSI',
  card_payment: 'Pago de tarjeta', card_cut: 'Corte de tarjeta', card_due: 'Fecha límite de pago', income: 'Ingreso esperado', goal: 'Meta con fecha',
};
export const PLAN_MODE_LABEL = { total_now: 'Gasto completo hoy', monthly: 'Una mensualidad por mes' };

const DISMISSED_KEY = 'plan_dismissed_recurring';
const PAGE = 2000;
const HISTORY_MONTHS = 6;

const monthlyOf = (amountCents, frequency) => Math.round((amountCents * FREQUENCIES[frequency].perYear) / 12);
const annualOf = (amountCents, frequency) => amountCents * FREQUENCIES[frequency].perYear;
const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const titleCase = (s) => String(s ?? '').toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
const requireCents = (v, msg) => {
  if (!Number.isSafeInteger(v) || v <= 0) throw new RangeError(msg);
  return v;
};

/** 'YYYY-MM-DD' -> medianoche local (epoch). Valida el día real del calendario. */
export function parseDateText(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ''));
  if (!m) throw new RangeError('Elige una fecha válida.');
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || y < 2000 || y > 2100) throw new RangeError('Elige una fecha válida.');
  return localMidnight(y, mo, d);
}

/** Últimos `n` meses (ascendente) que terminan en {year, month}. */
function lastMonths({ year, month }, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const t = addMonthsYM(year, month, -i);
    out.push({ year: t.y, month: t.m, ...monthRange(t.y, t.m) });
  }
  return out;
}

export function createPlanService(db, { clock = () => Date.now() } = {}) {
  async function lookups() {
    const [catList, accList] = await Promise.all([
      repo.categories.listCategories(db, { includeArchived: true }),
      repo.accounts.listAccounts(db, { includeArchived: true }),
    ]);
    return { catList, accList, categories: new Map(catList.map((c) => [c.id, c])), accounts: new Map(accList.map((a) => [a.id, a])) };
  }
  async function paged(sql, params, cap = 20000) {
    const rows = [];
    for (let offset = 0; offset < cap; offset += PAGE) {
      const page = await db.query(`${sql} LIMIT ? OFFSET ?`, [...params, PAGE, offset]);
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    return rows;
  }

  // =====================================================================================================
  // 1. Presupuestos por categoría
  // =====================================================================================================
  const toPseudoMovements = (totals, range) => totals.by_category.map((c) => ({
    kind: 'expense', status: 'confirmed', is_saving: 0, amount_cents: c.spend_cents, category_id: c.category_id, occurred_at: range.start,
  }));

  /**
   * Presupuestos del mes (por omisión el actual) con avance, alertas (≥80 % / ≥100 %), comparación con el mes
   * anterior e historial de cumplimiento de 6 meses. El gasto sale de stats.monthTotals (respeta divisiones y
   * reembolsos) y se evalúa con ledger/budgets.js; los topes históricos usan el tope vigente.
   */
  async function loadBudgets({ year, month, now = clock() } = {}) {
    const p = localParts(now);
    const cur = year && month ? { year, month } : { year: p.y, month: p.m };
    const months = lastMonths(cur, HISTORY_MONTHS);
    const [lk, budgets, totals] = await Promise.all([
      lookups(),
      repo.budgets.listBudgets(db),
      Promise.all(months.map((m) => repo.stats.monthTotals(db, { from: m.start, to: m.end }))),
    ]);
    const progressByMonth = months.map((m, k) => budgetProgress({
      budgets, movements: toPseudoMovements(totals[k], m), range: m, categories: lk.catList,
    }));
    const last = months.length - 1;
    const isCurrent = months[last].start <= now && now < months[last].end;
    const progress = progressByMonth[last];
    const items = budgets.map((b, i) => {
      const cat = lk.categories.get(b.category_id);
      const pr = progress[i];
      const prevSpent = progressByMonth[last - 1][i].spentCents;
      const history = months.map((m, k) => {
        const spent = progressByMonth[k][i].spentCents;
        return { year: m.year, month: m.month, spentCents: spent, capCents: b.cap_cents, met: spent <= b.cap_cents, partial: m.end > now, hasData: totals[k].spend_cents > 0 };
      });
      // Solo cuentan los meses ya cerrados en los que hubo gasto registrado: un mes vacío no "cumple" nada.
      const elapsed = history.filter((x) => !x.partial && x.hasData);
      return {
        categoryId: b.category_id, name: cat ? cat.name : b.category_name, colorIndex: cat ? colorIndexOf(cat) : 8,
        capCents: b.cap_cents, spentCents: pr.spentCents, remainingCents: pr.remainingCents, overCents: Math.max(0, -pr.remainingCents),
        percent: pr.percent, ratio: b.cap_cents > 0 ? pr.spentCents / b.cap_cents : 0, level: pr.level,
        prevSpentCents: prevSpent, deltaCents: pr.spentCents - prevSpent,
        history, metCount: elapsed.filter((x) => x.met).length, elapsedCount: elapsed.length,
      };
    });
    const byId = new Map(items.map((i) => [i.categoryId, i]));
    const alerts = budgetAlerts(progress).map((a) => ({
      categoryId: a.categoryId, name: byId.get(a.categoryId)?.name ?? '', level: a.level, percent: a.percent,
      message: a.level === 'over'
        ? `${byId.get(a.categoryId)?.name}: te pasaste del tope por ${formatMXN(byId.get(a.categoryId)?.overCents ?? 0)}.`
        : `${byId.get(a.categoryId)?.name}: llevas ${Math.round(a.percent)} % del tope.`,
    }));
    const covered = new Set();
    for (const b of budgets) for (const id of categoryFamily(b.category_id, lk.catList)) covered.add(id);
    const prevByCat = new Map(totals[last - 1].by_category.map((c) => [c.category_id, c.spend_cents]));
    const unbudgeted = totals[last].by_category
      .filter((c) => !covered.has(c.category_id) && c.spend_cents > 0)
      .map((c) => {
        const cat = lk.categories.get(c.category_id);
        const base = Math.max(c.spend_cents, prevByCat.get(c.category_id) ?? 0);
        return {
          categoryId: c.category_id, name: cat ? cat.name : c.name, colorIndex: cat ? colorIndexOf(cat) : 8,
          spentCents: c.spend_cents, suggestedCapCents: Math.max(10000, Math.ceil(base / 10000) * 10000),
        };
      });
    const capCents = items.reduce((s, i) => s + i.capCents, 0);
    const spentCents = items.reduce((s, i) => s + i.spentCents, 0);
    return {
      year: cur.year, month: cur.month, isCurrent, daysLeft: isCurrent ? daysInMonth(cur.year, cur.month) - p.d + 1 : 0,
      items, alerts, unbudgeted,
      totals: { capCents, spentCents, remainingCents: capCents - spentCents, ratio: capCents > 0 ? spentCents / capCents : 0 },
      options: lk.catList.filter((c) => c.kind === 'expense' && !c.archived)
        .map((c) => ({ value: c.id, label: c.name, colorIndex: colorIndexOf(c), hasBudget: byId.has(c.id) })),
    };
  }

  /** Crea o cambia el tope de una categoría (reactiva si estaba quitado). */
  async function saveBudget({ categoryId, capCents }) {
    requireCents(capCents, 'El tope debe ser mayor a cero.');
    const cat = await repo.categories.getCategory(db, categoryId);
    if (!cat || cat.kind !== 'expense') throw new RangeError('Elige una categoría de gasto.');
    return repo.budgets.upsertBudget(db, { category_id: categoryId, cap_cents: capCents });
  }
  const removeBudget = (categoryId) => repo.budgets.deactivateBudget(db, categoryId);

  // =====================================================================================================
  // 2. Suscripciones y pagos recurrentes
  // =====================================================================================================
  async function lastChargeOf(r) {
    const rows = await db.query(
      `SELECT amount_cents, occurred_at FROM movements
       WHERE kind = 'expense' AND status IN ('confirmed','pending') AND (recurring_id = ? OR (? IS NOT NULL AND merchant_norm = ?))
       ORDER BY occurred_at DESC, id DESC LIMIT 1`,
      [r.id, r.merchant_norm ?? null, r.merchant_norm ?? null],
    );
    return rows[0] ?? null;
  }

  async function toRecurringItem(r, lk, now) {
    const last = r.kind === 'income' ? null : await lastChargeOf(r);
    const freq = FREQUENCIES[r.frequency];
    const change = last && r.active && r.amount_kind === 'fixed' && last.amount_cents !== r.amount_cents
      ? { lastCents: last.amount_cents, lastAt: last.occurred_at, deltaCents: last.amount_cents - r.amount_cents,
        percent: Math.round(((last.amount_cents - r.amount_cents) / r.amount_cents) * 1000) / 10 }
      : null;
    const days = daysBetween(now, r.next_due);
    return {
      id: r.id, name: r.name, kind: r.kind, kindLabel: RECURRING_KINDS[r.kind] ?? r.kind,
      amountCents: r.amount_cents, amountKind: r.amount_kind, estimated: r.amount_kind === 'estimated',
      frequency: r.frequency, frequencyLabel: freq.label,
      monthlyCents: monthlyOf(r.amount_cents, r.frequency), annualCents: annualOf(r.amount_cents, r.frequency),
      anchorDate: r.anchor_date, nextDue: r.next_due, nextDueText: dayKey(r.next_due), daysToDue: days, dueNow: days <= 0,
      active: Boolean(r.active), source: r.source, accountId: r.account_id ?? null,
      accountName: r.account_id != null ? lk.accounts.get(r.account_id)?.name ?? null : null,
      categoryId: r.category_id ?? null, categoryName: r.category_id != null ? lk.categories.get(r.category_id)?.name ?? null : null,
      merchantNorm: r.merchant_norm ?? null,
      lastCharge: last ? { amountCents: last.amount_cents, at: last.occurred_at } : null, change,
    };
  }

  /** Qué ya está registrado (por nombre o comercio) para no sugerirlo otra vez. */
  function knownKeys(rows) {
    const keys = new Set();
    for (const r of rows) { keys.add(plain(r.name)); if (r.merchant_norm) keys.add(plain(r.merchant_norm)); }
    return keys;
  }
  const isKnown = (keys, name) => {
    const n = plain(name);
    if (!n) return true;
    if (keys.has(n)) return true;
    for (const k of keys) if (k.length >= 4 && n.length >= 4 && (k.includes(n) || n.includes(k))) return true;
    return false;
  };
  async function dismissedList() {
    const v = await repo.settings.getSetting(db, DISMISSED_KEY, []);
    return Array.isArray(v) ? v.map(String) : [];
  }

  /**
   * Sugerencias de recurrentes a partir de los últimos 6 meses de gastos (ledger/recurring.detectRecurring).
   * SOLO LEE: nunca crea nada. Excluye lo ya registrado, lo descartado y lo inactivo; la periodicidad trimestral
   * no existe en el esquema de `recurring`, así que no se sugiere.
   */
  async function detectSuggestions({ now = clock() } = {}) {
    const from = addMonths(startOfLocalDay(now), -HISTORY_MONTHS);
    const [movs, existing, dismissed] = await Promise.all([
      paged(
        `SELECT id, account_id, kind, status, direction, amount_cents, occurred_at, merchant_norm, category_id, is_saving
         FROM movements WHERE kind = 'expense' AND status IN ('confirmed','pending') AND occurred_at >= ? AND occurred_at < ?
         ORDER BY occurred_at, id`,
        [from, addLocalDays(startOfLocalDay(now), 1)], 10000,
      ),
      repo.recurring.listRecurring(db, { activeOnly: false, limit: 200 }),
      dismissedList(),
    ]);
    const keys = knownKeys(existing);
    const dismissedKeys = new Set(dismissed.map(plain));
    const lastAccount = new Map();
    for (const m of movs) if (m.merchant_norm && m.account_id != null) lastAccount.set(m.merchant_norm, m.account_id);
    return detectRecurring(movs, { now })
      .filter((d) => d.active !== false && FREQUENCIES[d.period] && !isKnown(keys, d.merchantNorm) && !dismissedKeys.has(plain(d.merchantNorm)))
      .map((d) => ({
        key: d.merchantNorm, merchantNorm: d.merchantNorm, name: titleCase(d.merchantNorm), amountCents: d.amountCents,
        frequency: d.period, frequencyLabel: FREQUENCIES[d.period].label, occurrences: d.occurrences, lastAt: d.lastAt, nextAt: d.nextAt,
        nextAtText: dayKey(d.nextAt), confidence: d.confidence, confidenceLabel: d.confidence >= 0.7 ? 'Alta' : 'Media',
        monthlyCents: d.monthlyCents, annualCents: d.annualCents, categoryId: d.categoryId ?? null,
        accountId: lastAccount.get(d.merchantNorm) ?? null,
      }));
  }

  /** Lista de suscripciones y pagos recurrentes (los ingresos esperados van aparte), con totales y sugerencias. */
  async function loadRecurring({ now = clock() } = {}) {
    const [lk, rows] = await Promise.all([lookups(), repo.recurring.listRecurring(db, { activeOnly: false, limit: 200 })]);
    const all = await Promise.all(rows.map((r) => toRecurringItem(r, lk, now)));
    const outflow = all.filter((i) => i.kind !== 'income');
    const active = outflow.filter((i) => i.active);
    let suggestions = [];
    let suggestionsFailed = false;
    try { suggestions = await detectSuggestions({ now }); } catch { suggestionsFailed = true; }
    const next = [...active].sort((a, b) => a.nextDue - b.nextDue)[0] ?? null;
    return {
      items: active.sort((a, b) => a.nextDue - b.nextDue || a.id - b.id),
      paused: outflow.filter((i) => !i.active),
      income: all.filter((i) => i.kind === 'income'),
      totals: {
        monthlyCents: active.reduce((s, i) => s + i.monthlyCents, 0),
        annualCents: active.reduce((s, i) => s + i.annualCents, 0),
        count: active.length,
      },
      next: next ? { id: next.id, name: next.name, dueAt: next.nextDue, amountCents: next.amountCents, daysToDue: next.daysToDue } : null,
      changes: active.filter((i) => i.change),
      suggestions, suggestionsFailed,
    };
  }

  async function recurringFormOptions() {
    const lk = await lookups();
    return {
      kinds: Object.entries(RECURRING_KINDS).map(([value, label]) => ({ value, label })),
      frequencies: Object.entries(FREQUENCIES).map(([value, f]) => ({ value, label: f.label })),
      amountKinds: [{ value: 'fixed', label: 'Siempre el mismo importe' }, { value: 'estimated', label: 'Importe aproximado' }],
      accounts: [{ value: '', label: 'Sin cuenta' }, ...lk.accList.filter((a) => !a.archived).map((a) => ({ value: a.id, label: a.name }))],
      categories: [{ value: '', label: 'Sin categoría' }, ...lk.catList.filter((c) => !c.archived && c.kind === 'expense').map((c) => ({ value: c.id, label: c.name }))],
      todayText: dayKey(clock()),
    };
  }

  /**
   * Alta o edición. `firstDate` ('YYYY-MM-DD') es el próximo cobro. Crear exige confirmación explícita del
   * usuario (esta función solo se llama desde un formulario); `source:'detected'` marca las que vienen de una sugerencia.
   */
  async function saveRecurring({ id = null, name, kind = 'subscription', amountCents, amountKind = 'fixed', frequency = 'monthly',
    firstDate, accountId = null, categoryId = null, merchantNorm = null, source = 'manual' }, { now = clock() } = {}) {
    const clean = String(name ?? '').trim();
    if (!clean) throw new RangeError('Escribe un nombre.');
    requireCents(amountCents, 'El importe debe ser mayor a cero.');
    if (!FREQUENCIES[frequency]) throw new RangeError('Elige la frecuencia.');
    if (!RECURRING_KINDS[kind]) throw new RangeError('Elige el tipo.');
    if (!['fixed', 'estimated'].includes(amountKind)) throw new RangeError('Elige si el importe es fijo o aproximado.');
    const anchor = parseDateText(firstDate);
    const fields = {
      name: clean.slice(0, 80), kind, amount_cents: amountCents, amount_kind: amountKind, frequency, anchor_date: anchor,
      account_id: accountId ? Number(accountId) : null, category_id: categoryId ? Number(categoryId) : null,
    };
    let row;
    if (id == null) {
      row = await repo.recurring.createRecurring(db, { ...fields, merchant_norm: merchantNorm, source: source === 'detected' ? 'detected' : 'manual' }, { now });
    } else {
      const probe = { ...fields, next_due: anchor };
      const today = startOfLocalDay(now);
      fields.next_due = anchor >= today ? anchor : repo.recurring.nextDueAfter(probe, today - 1);
      row = await repo.recurring.updateRecurring(db, id, fields);
    }
    return toRecurringItem(row, await lookups(), now);
  }
  /** Confirma una sugerencia detectada (el usuario revisó y editó el formulario). */
  const confirmSuggestion = (fields, opts) => saveRecurring({ ...fields, source: 'detected' }, opts);
  async function dismissSuggestion(merchantNorm) {
    const list = await dismissedList();
    if (!list.some((x) => plain(x) === plain(merchantNorm))) list.push(String(merchantNorm));
    await repo.settings.setSetting(db, DISMISSED_KEY, list.slice(-200));
    return true;
  }
  async function markCharged(id, { now = clock() } = {}) {
    return toRecurringItem(await repo.recurring.markCharged(db, id), await lookups(), now);
  }
  async function setRecurringActive(id, active, { now = clock() } = {}) {
    return toRecurringItem(await repo.recurring.setRecurringActive(db, id, active), await lookups(), now);
  }
  const deleteRecurring = (id) => repo.recurring.deleteRecurring(db, id);
  /** Acepta el último importe cobrado como el nuevo importe del recurrente. */
  async function applyLastCharge(id, { now = clock() } = {}) {
    const r = await repo.recurring.getRecurring(db, id);
    if (!r) throw new Error('Ese pago ya no existe.');
    const last = await lastChargeOf(r);
    if (!last) throw new RangeError('No hay un cargo reciente con qué comparar.');
    return toRecurringItem(await repo.recurring.updateRecurring(db, id, { amount_cents: last.amount_cents }), await lookups(), now);
  }

  // =====================================================================================================
  // 4. Tarjetas de crédito (se define antes del calendario, que usa sus fechas)
  // =====================================================================================================
  /** Movimientos de la tarjeta para cardSummary sin traer todo el historial: un agregado hasta el corte + filas posteriores. */
  async function cardMovements(account, now) {
    const hasCycle = account.statement_day && account.payment_due_day;
    if (!hasCycle) {
      return paged(
        `SELECT id, account_id, kind, status, direction, amount_cents, occurred_at FROM movements
         WHERE account_id = ? AND status IN ('confirmed','pending') AND occurred_at >= ? ORDER BY occurred_at, id`,
        [account.id, account.opening_date],
      );
    }
    const cutEnd = addLocalDays(cutDates(account.statement_day, now).lastCut, 1);
    const net = (await db.query(
      `SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_cents ELSE -amount_cents END), 0) AS net
       FROM movements WHERE account_id = ? AND status IN ('confirmed','pending') AND occurred_at >= ? AND occurred_at < ?`,
      [account.id, account.opening_date, cutEnd],
    ))[0].net;
    const rows = await paged(
      `SELECT id, account_id, kind, status, direction, amount_cents, occurred_at FROM movements
       WHERE account_id = ? AND status IN ('confirmed','pending') AND occurred_at >= ? ORDER BY occurred_at, id`,
      [account.id, Math.max(account.opening_date, cutEnd)],
    );
    const base = net === 0 ? [] : [{
      id: `agg_${account.id}`, account_id: account.id, kind: 'adjustment', status: 'confirmed', direction: net > 0 ? 'in' : 'out',
      amount_cents: Math.abs(net), occurred_at: Math.max(account.opening_date, cutEnd - 1),
    }];
    return [...base, ...rows];
  }

  function scheduleOf(plan, account, now) {
    const today = startOfLocalDay(now);
    return repo.installmentPlans.planSchedule(plan, account).map((i) => ({
      n: i.n, cutDate: i.cutDate, dueDate: i.dueDate, amountCents: i.amountCents,
      state: i.dueDate <= today ? 'paid' : i.cutDate <= today ? 'billed' : 'pending',
    }));
  }
  function planItem(plan, account, now) {
    const schedule = scheduleOf(plan, account, now);
    const pending = schedule.filter((i) => i.state === 'pending');
    const sum = (a) => a.reduce((s, i) => s + i.amountCents, 0);
    return {
      id: plan.id, accountId: plan.account_id, merchant: plan.merchant || 'Compra a meses', totalCents: plan.total_cents, months: plan.months,
      mode: plan.mode, modeLabel: PLAN_MODE_LABEL[plan.mode], startDate: plan.start_date, movementId: plan.movement_id ?? null,
      monthlyCents: schedule[0]?.amountCents ?? 0,
      billedCount: schedule.filter((i) => i.state !== 'pending').length, paidCount: schedule.filter((i) => i.state === 'paid').length,
      pendingCount: pending.length, pendingCents: sum(pending), next: pending[0] ?? null, finished: pending.length === 0, schedule,
      // Sin doble conteo: la compra ya está en la deuda de la tarjeta; solo en modo `monthly` pesa cada mensualidad en el presupuesto.
      countingNote: plan.mode === 'monthly'
        ? 'Cada mensualidad cuenta como gasto en el mes en que se factura; la compra completa no se cuenta.'
        : 'La compra completa cuenta como gasto hoy; las mensualidades no suman otra vez.',
    };
  }

  async function buildCard(account, now) {
    const [movements, plans] = await Promise.all([cardMovements(account, now), repo.installmentPlans.listPlansByAccount(db, account.id, { limit: 200 })]);
    const s = cardSummary({ account, movements, now, plans });
    const items = plans.map((p) => planItem(p, account, now));
    const cycle = s.cycle;
    let status = 'setup';
    let statusLabel = 'Falta configurar el corte y la fecha límite';
    if (cycle) {
      if (cycle.overdue) { status = 'overdue'; statusLabel = `Pago vencido hace ${Math.abs(cycle.daysToDue)} día${Math.abs(cycle.daysToDue) === 1 ? '' : 's'}`; }
      else if (cycle.noInterestPaymentCents === 0) { status = 'paid'; statusLabel = 'Estado pagado'; }
      else if (cycle.daysToDue <= 5) { status = 'due_soon'; statusLabel = cycle.daysToDue === 0 ? 'Vence hoy' : `Vence en ${cycle.daysToDue} día${cycle.daysToDue === 1 ? '' : 's'}`; }
      else { status = 'ok'; statusLabel = `Vence en ${cycle.daysToDue} días`; }
    }
    const open = items.filter((p) => !p.finished);
    return {
      id: account.id, name: account.name, last4: account.last4 ?? null, bank: account.bank ?? null,
      statementDay: account.statement_day ?? null, paymentDueDay: account.payment_due_day ?? null,
      debtCents: s.debtCents, limitCents: s.creditLimitCents, availableCents: s.availableCreditCents,
      usedRatio: s.creditLimitCents ? Math.min(1, s.debtCents / s.creditLimitCents) : null,
      cycle: cycle ? { ...cycle } : null, hasCycle: Boolean(cycle), status, statusLabel,
      msi: {
        plansCount: items.length, activeCount: open.length, pendingCents: open.reduce((t, p) => t + p.pendingCents, 0),
        pendingCount: open.reduce((t, p) => t + p.pendingCount, 0), nextMonthlyCents: open.reduce((t, p) => t + (p.next ? p.next.amountCents : 0), 0),
      },
      plans: items,
    };
  }
  const creditAccounts = async () => (await repo.accounts.listAccounts(db)).filter((a) => a.kind === 'credit');

  async function loadCards({ now = clock() } = {}) {
    const cards = await Promise.all((await creditAccounts()).map((a) => buildCard(a, now)));
    return {
      cards: cards.map(({ plans, ...c }) => c),
      totals: {
        debtCents: cards.reduce((s, c) => s + c.debtCents, 0),
        noInterestCents: cards.reduce((s, c) => s + (c.cycle?.noInterestPaymentCents ?? 0), 0),
        msiPendingCents: cards.reduce((s, c) => s + c.msi.pendingCents, 0),
      },
    };
  }

  async function loadCardDetail(accountId, { now = clock() } = {}) {
    const account = await repo.accounts.getAccount(db, accountId);
    if (!account || account.kind !== 'credit') return null;
    const card = await buildCard(account, now);
    const rows = await db.query(
      `SELECT * FROM movements WHERE account_id = ? AND kind = 'expense' AND status IN ('confirmed','pending') AND installment_plan_id IS NULL
       ORDER BY occurred_at DESC, id DESC LIMIT 30`,
      [accountId],
    );
    const candidates = rows.map((m) => ({ id: m.id, merchant: merchantLabel(m), amountCents: m.amount_cents, occurredAt: m.occurred_at }));
    return { ...card, candidates, archived: Boolean(account.archived) };
  }

  /** Alta de plan MSI desde un movimiento de tarjeta. */
  async function createPlanFromMovement(movementId, { months, mode = 'total_now', merchant } = {}, { now = clock() } = {}) {
    if (!Number.isInteger(months) || months < 2 || months > 60) throw new RangeError('Los meses deben ser entre 2 y 60.');
    if (!PLAN_MODE_LABEL[mode]) throw new RangeError('Elige cómo contar el plan.');
    const mv = await repo.movements.getMovement(db, movementId);
    if (!mv) throw new Error('Ese movimiento ya no existe.');
    const acc = mv.account_id != null ? await repo.accounts.getAccount(db, mv.account_id) : null;
    if (!acc || acc.kind !== 'credit') throw new RangeError('Solo una compra con tarjeta de crédito puede pasar a meses.');
    if (mv.installment_plan_id != null) throw new RangeError('Esa compra ya tiene un plan a meses.');
    const clean = String(merchant ?? '').trim();
    const plan = await repo.installmentPlans.createPlanForMovement(db, movementId, { months, mode, merchant: clean || undefined, now });
    return planItem(plan, acc, now);
  }
  async function setPlanMode(planId, mode, { now = clock() } = {}) {
    const plan = await repo.installmentPlans.setPlanMode(db, planId, mode);
    return planItem(plan, await repo.accounts.getAccount(db, plan.account_id), now);
  }
  const deletePlan = (planId) => repo.installmentPlans.deletePlan(db, planId);

  // =====================================================================================================
  // 3. Calendario financiero
  // =====================================================================================================
  const mkEvent = (e) => ({
    amountCents: null, direction: 'info', estimated: false, overdue: false, href: null, accountId: null, ...e,
    typeLabel: EVENT_TYPE_LABEL[e.type] ?? e.type, dayKey: dayKey(e.dueAt),
  });

  /** Eventos en [from, to): compromisos + cortes/límites de tarjeta + ingresos esperados + metas con fecha. */
  async function eventsBetween(from, to, now) {
    const today = startOfLocalDay(now);
    const [commitments, recs, lk, goals] = await Promise.all([
      repo.commitments.buildCommitments(db, { from, to, now }),
      repo.recurring.listRecurring(db, { activeOnly: false, limit: 200 }),
      lookups(),
      repo.goals.listGoals(db),
    ]);
    const recKind = new Map(recs.map((r) => [r.id, r.kind]));
    const out = [];
    const cardPayAt = new Set();
    for (const c of commitments) {
      if (c.kind === 'recurring') {
        const k = recKind.get(c.sourceId);
        out.push(mkEvent({
          id: `rec-${c.sourceId}-${c.dueAt}`, type: k === 'subscription' || k === 'bill' ? k : 'recurring', label: c.label, dueAt: c.dueAt,
          amountCents: c.amount_cents, direction: 'out', estimated: c.amountKind === 'estimated', sourceId: c.sourceId, href: '#/suscripciones',
        }));
      } else if (c.kind === 'installment') {
        out.push(mkEvent({
          id: `msi-${c.sourceId}-${c.n}`, type: 'installment', label: `${c.label} · ${c.n} de ${c.months}`, dueAt: c.dueAt,
          amountCents: c.amount_cents, direction: 'info', sourceId: c.sourceId, accountId: c.accountId, href: `#/tarjetas/${c.accountId}`,
        }));
      } else if (c.kind === 'card_payment') {
        cardPayAt.add(`${c.accountId}-${c.dueAt}`);
        out.push(mkEvent({
          id: `pay-${c.accountId}-${c.dueAt}`, type: 'card_payment', label: c.label, dueAt: c.dueAt, amountCents: c.amount_cents,
          direction: 'out', overdue: c.dueAt < today, sourceId: c.accountId, accountId: c.accountId, href: `#/tarjetas/${c.accountId}`,
        }));
      }
    }
    for (const r of recs.filter((x) => x.active && x.kind === 'income')) {
      for (const dueAt of repo.recurring.recurringOccurrences(r, Math.max(from, today), to)) {
        out.push(mkEvent({
          id: `inc-${r.id}-${dueAt}`, type: 'income', label: r.name, dueAt, amountCents: r.amount_cents, direction: 'in',
          estimated: r.amount_kind === 'estimated', sourceId: r.id, href: '#/suscripciones',
        }));
      }
    }
    // Cortes y fechas límite: se recorren los meses del rango (más uno antes: el límite cae el mes siguiente al corte).
    const f = localParts(from);
    const t = localParts(to - 1);
    const span = (t.y * 12 + t.m) - (f.y * 12 + f.m) + 2;
    for (const a of lk.accList.filter((x) => x.kind === 'credit' && !x.archived && x.statement_day && x.payment_due_day)) {
      for (let k = -1; k < span; k++) {
        const mm = addMonthsYM(f.y, f.m, k);
        const cut = dateInMonth(mm.y, mm.m, a.statement_day);
        const due = dueDateAfterCut(cut, a.payment_due_day);
        if (cut >= from && cut < to) {
          out.push(mkEvent({ id: `cut-${a.id}-${cut}`, type: 'card_cut', label: `Corte ${a.name}`, dueAt: cut, sourceId: a.id, accountId: a.id, href: `#/tarjetas/${a.id}` }));
        }
        if (due >= from && due < to && !cardPayAt.has(`${a.id}-${due}`)) {
          out.push(mkEvent({ id: `due-${a.id}-${due}`, type: 'card_due', label: `Fecha límite ${a.name}`, dueAt: due, sourceId: a.id, accountId: a.id, href: `#/tarjetas/${a.id}` }));
        }
      }
    }
    for (const g of goals) {
      if (g.target_date == null || g.target_date < from || g.target_date >= to) continue;
      const remaining = g.target_cents - g.saved_cents;
      if (remaining <= 0) continue;
      out.push(mkEvent({ id: `goal-${g.id}`, type: 'goal', label: g.name, dueAt: startOfLocalDay(g.target_date), amountCents: remaining, sourceId: g.id }));
    }
    const ORDER = { card_payment: 0, subscription: 1, bill: 1, recurring: 1, installment: 2, income: 3, card_due: 4, card_cut: 5, goal: 6 };
    return out.sort((a, b) => a.dueAt - b.dueAt || ORDER[a.type] - ORDER[b.type] || a.label.localeCompare(b.label, 'es'));
  }

  const sumBy = (events, pred) => events.filter(pred).reduce((s, e) => s + e.amountCents, 0);
  /**
   * Calendario del mes + lista de los próximos 30 días. Salidas = pagos recurrentes + pagos de tarjeta; las
   * mensualidades MSI se listan pero NO suman a las salidas (ya van dentro del pago de la tarjeta).
   * `buildCommitments` solo mira hacia adelante: un mes pasado muestra cortes y límites, no compromisos.
   */
  async function loadCalendar({ year, month, now = clock(), horizonDays = 30 } = {}) {
    const p = localParts(now);
    const cur = year && month ? { year, month } : { year: p.y, month: p.m };
    const range = monthRange(cur.year, cur.month);
    const today = startOfLocalDay(now);
    const upTo = addLocalDays(today, horizonDays);
    const all = await eventsBetween(Math.min(range.start, today), Math.max(range.end, upTo), now);
    const inMonth = all.filter((e) => e.dueAt >= range.start && e.dueAt < range.end);
    const upcoming = all.filter((e) => (e.dueAt >= today && e.dueAt < upTo) || (e.overdue && e.type === 'card_payment'));
    const dim = daysInMonth(cur.year, cur.month);
    const days = [];
    for (let d = 1; d <= dim; d++) {
      const at = localMidnight(cur.year, cur.month, d);
      const events = inMonth.filter((e) => e.dueAt === at);
      days.push({
        day: d, at, dayKey: dayKey(at), isToday: at === today, isPast: at < today, events, count: events.length,
        outCents: sumBy(events, (e) => e.direction === 'out'), inCents: sumBy(events, (e) => e.direction === 'in'),
      });
    }
    const groups = [];
    for (const e of upcoming) {
      const key = e.overdue ? 'vencido' : e.dayKey;
      let g = groups.find((x) => x.key === key);
      if (!g) { g = { key, dueAt: e.dueAt, overdue: Boolean(e.overdue), events: [] }; groups.push(g); }
      g.events.push(e);
    }
    return {
      year: cur.year, month: cur.month, isCurrent: cur.year === p.y && cur.month === p.m,
      firstOffset: (localParts(range.start).dow + 6) % 7, // semana de lunes a domingo
      daysInMonth: dim, days,
      totals: {
        outCents: sumBy(inMonth, (e) => e.direction === 'out'), inCents: sumBy(inMonth, (e) => e.direction === 'in'),
        installmentsCents: sumBy(inMonth, (e) => e.type === 'installment'), count: inMonth.length,
      },
      upcoming: {
        groups, count: upcoming.length, days: horizonDays,
        outCents: sumBy(upcoming, (e) => e.direction === 'out'), inCents: sumBy(upcoming, (e) => e.direction === 'in'),
      },
    };
  }

  return {
    // presupuestos
    loadBudgets, saveBudget, removeBudget,
    // suscripciones y recurrentes
    loadRecurring, detectSuggestions, confirmSuggestion, dismissSuggestion, saveRecurring, markCharged, setRecurringActive, deleteRecurring,
    applyLastCharge, recurringFormOptions,
    // calendario
    loadCalendar,
    // tarjetas
    loadCards, loadCardDetail, createPlanFromMovement, setPlanMode, deletePlan,
  };
}
