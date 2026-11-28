// Detección de gastos recurrentes (suscripciones, renta, servicios) y su proyección. Puro.
import { DAY_MS, addMonths, addLocalDays, startOfLocalDay } from './time.js';
import { counts } from './semantics.js';

export const PERIODS = {
  weekly: { days: 7, tol: 1, perYear: 52 },
  biweekly: { days: 14, tol: 2, perYear: 26 },
  monthly: { days: 30.4, tol: 3.5, perYear: 12 },
  bimonthly: { days: 61, tol: 5, perYear: 6 },
  quarterly: { days: 91, tol: 7, perYear: 4 },
  yearly: { days: 365, tol: 12, perYear: 1 },
};
const median = (xs) => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : Math.round((s[n / 2 - 1] + s[n / 2]) / 2); };

function periodOf(intervals, minShare) {
  let best = null;
  for (const [name, p] of Object.entries(PERIODS)) {
    const ok = intervals.filter((d) => Math.abs(d - p.days) <= p.tol).length;
    const share = ok / intervals.length;
    if (share >= minShare && (!best || share > best.share)) best = { name, share };
  }
  return best;
}
export function nextOccurrence(lastAt, period) {
  if (period === 'weekly') return addLocalDays(lastAt, 7);
  if (period === 'biweekly') return addLocalDays(lastAt, 14);
  const months = { monthly: 1, bimonthly: 2, quarterly: 3, yearly: 12 }[period];
  return addMonths(lastAt, months);
}
/**
 * Agrupa por comercio normalizado + monto aproximado (±tolerancia) y busca periodicidad estable.
 * @returns {Array<{merchantNorm, amountCents, period, occurrences, lastAt, nextAt, confidence, monthlyCents, annualCents, categoryId}>}
 */
export function detectRecurring(movements, { minOccurrences = 3, amountTolerance = 0.1, minShare = 0.7, now } = {}) {
  const spend = movements.filter((m) => m.kind === 'expense' && m.direction === 'out' && counts(m) && !m.is_saving && m.merchant_norm);
  const groups = new Map();
  for (const m of spend) { (groups.get(m.merchant_norm) || groups.set(m.merchant_norm, []).get(m.merchant_norm)).push(m); }
  const out = [];
  for (const [merchantNorm, list] of groups) {
    // Clústeres de monto: se toma la mediana y se conservan cobros dentro de la tolerancia.
    const med = median(list.map((m) => m.amount_cents));
    const near = list.filter((m) => Math.abs(m.amount_cents - med) <= med * amountTolerance).sort((a, b) => a.occurred_at - b.occurred_at);
    if (near.length < minOccurrences) continue;
    const days = near.map((m) => startOfLocalDay(m.occurred_at));
    const intervals = days.slice(1).map((d, i) => (d - days[i]) / DAY_MS).filter((d) => d > 0);
    if (intervals.length < minOccurrences - 1) continue;
    const per = periodOf(intervals, minShare);
    if (!per) continue;
    const amountCents = median(near.map((m) => m.amount_cents));
    const lastAt = near[near.length - 1].occurred_at;
    const perYear = PERIODS[per.name].perYear;
    const annualCents = amountCents * perYear;
    const cat = near[near.length - 1].category_id ?? null;
    out.push({ merchantNorm, amountCents, period: per.name, occurrences: near.length, lastAt, nextAt: nextOccurrence(lastAt, per.name),
      confidence: Math.round(per.share * Math.min(1, near.length / 6) * 100) / 100, annualCents, monthlyCents: Math.round(annualCents / 12), categoryId: cat,
      active: now == null ? true : nextOccurrence(lastAt, per.name) + 2 * PERIODS[per.name].days * DAY_MS >= now });
  }
  return out.sort((a, b) => b.monthlyCents - a.monthlyCents || (a.merchantNorm < b.merchantNorm ? -1 : 1));
}
export function recurringTotals(list) {
  const active = list.filter((r) => r.active !== false);
  const annualCents = active.reduce((s, r) => s + r.annualCents, 0);
  return { monthlyCents: active.reduce((s, r) => s + r.monthlyCents, 0), annualCents, count: active.length };
}
/** Cobros esperados de cada recurrente dentro de [from, to). */
export function upcomingCharges(list, from, to) {
  const out = [];
  for (const r of list) {
    if (r.active === false) continue;
    let at = r.nextAt;
    for (let guard = 0; guard < 400 && at < to; guard++) {
      if (at >= from) out.push({ kind: 'recurring', merchantNorm: r.merchantNorm, dueAt: at, amount_cents: r.amountCents, accountId: r.accountId ?? null, countsAgainstBudget: true });
      at = nextOccurrence(at, r.period);
    }
  }
  return out.sort((a, b) => a.dueAt - b.dueAt);
}
