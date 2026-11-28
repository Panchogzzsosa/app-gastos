// Tarjeta de crédito mexicana: ciclo de corte, fecha límite, pago para no generar intereses,
// pago mínimo y Meses Sin Intereses (MSI). Puro.
import { allocate } from '../core/money.js';
import { addLocalDays, addMonthsYM, dateInMonth, daysBetween, localParts, startOfLocalDay } from './time.js';
import { counts } from './semantics.js';
import { signed } from './balances.js';

const cutIn = (y, m, day) => dateInMonth(y, m, day);
/** Corte vigente (el último ≤ hoy; el día del corte ya cuenta como cortado), anterior y próximo. */
export function cutDates(statementDay, now) {
  const today = startOfLocalDay(now), p = localParts(now);
  let lastCut = cutIn(p.y, p.m, statementDay);
  if (lastCut > today) { const t = addMonthsYM(p.y, p.m, -1); lastCut = cutIn(t.y, t.m, statementDay); }
  const lp = localParts(lastCut);
  const n = addMonthsYM(lp.y, lp.m, 1), pr = addMonthsYM(lp.y, lp.m, -1);
  return { prevCut: cutIn(pr.y, pr.m, statementDay), lastCut, nextCut: cutIn(n.y, n.m, statementDay) };
}
/** Fecha límite de pago del estado que cierra en `cut`: primer `dueDay` estrictamente posterior. */
export function dueDateAfterCut(cut, dueDay) {
  const p = localParts(cut);
  const same = dateInMonth(p.y, p.m, dueDay);
  if (same > cut) return same;
  const n = addMonthsYM(p.y, p.m, 1);
  return dateInMonth(n.y, n.m, dueDay);
}
/** Corte que factura un cargo hecho en `ts` (primer corte ≥ ese día). */
export function cutForCharge(statementDay, ts) {
  const day = startOfLocalDay(ts), p = localParts(ts);
  const c = cutIn(p.y, p.m, statementDay);
  if (c >= day) return c;
  const n = addMonthsYM(p.y, p.m, 1);
  return cutIn(n.y, n.m, statementDay);
}
/** Cuándo sale el dinero de la cuenta de pago por un cargo con tarjeta hecho en `ts`. */
export function dueDateForCharge(account, ts) { return dueDateAfterCut(cutForCharge(account.statement_day, ts), account.payment_due_day); }

// ---------- MSI ----------
/** Mensualidades de un plan: la 1ª se factura en el primer corte ≥ fecha de compra. Σ = total. */
export function installmentSchedule(plan, account) {
  const amounts = allocate(plan.total_cents, Array(plan.months).fill(1));
  const first = cutForCharge(account.statement_day, plan.start_date);
  const fp = localParts(first);
  return amounts.map((amountCents, i) => {
    const t = addMonthsYM(fp.y, fp.m, i);
    const cutDate = cutIn(t.y, t.m, account.statement_day);
    return { n: i + 1, cutDate, dueDate: dueDateAfterCut(cutDate, account.payment_due_day), amountCents };
  });
}
export function installmentStatus(plan, account, now) {
  const today = startOfLocalDay(now);
  const all = installmentSchedule(plan, account);
  const billed = all.filter((i) => i.cutDate <= today), pending = all.filter((i) => i.cutDate > today);
  const sum = (a) => a.reduce((s, i) => s + i.amountCents, 0);
  return { plan_id: plan.id, billedCount: billed.length, pendingCount: pending.length, billedCents: sum(billed), pendingCents: sum(pending),
    monthlyCents: all[0]?.amountCents ?? 0, next: pending[0] ?? null, schedule: all };
}
/**
 * Ajusta la lista para gasto según el modo de cada plan, sin doble conteo:
 *  - total_now: la compra ya cuenta completa; las mensualidades futuras no suman gasto.
 *  - monthly: la compra se sustituye por mensualidades sintéticas (las ya facturadas cuentan como gasto;
 *    las futuras se devuelven en `upcoming` como compromisos del presupuesto).
 * @returns {{spendMovements:Array, upcoming:Array}}
 */
export function applyInstallmentModes(movements, plans, accounts, now) {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const replaced = new Map();
  const synthetic = [], upcoming = [];
  for (const plan of plans) {
    const account = acc.get(plan.account_id);
    if (plan.mode !== 'monthly' || !account || plan.movement_id == null) continue;
    const purchase = movements.find((m) => m.id === plan.movement_id);
    if (!purchase) continue;
    replaced.set(purchase.id, true);
    for (const inst of installmentSchedule(plan, account)) {
      if (inst.cutDate <= now) synthetic.push({ id: `msi_${plan.id}_${inst.n}`, kind: 'expense', status: 'confirmed', direction: 'out', amount_cents: inst.amountCents,
        occurred_at: inst.cutDate, category_id: purchase.category_id ?? null, account_id: plan.account_id, installment_plan_id: plan.id, synthetic: true });
      else upcoming.push({ kind: 'msi', planId: plan.id, dueAt: inst.cutDate, amount_cents: inst.amountCents, countsAgainstBudget: true, label: plan.merchant ?? 'MSI' });
    }
  }
  return { spendMovements: movements.filter((m) => !replaced.has(m.id)).concat(synthetic), upcoming };
}

// ---------- Resumen de tarjeta ----------
/**
 * @param {{account:object, movements:Array, now:number, plans?:Array, minRate?:number, minFloorCents?:number}} p
 * Pago mínimo: estimación parametrizable = max(piso, tasa × saldo del estado), acotado al pago sin intereses.
 * Pagos posteriores al corte = patas `in` de kind card_payment.
 */
export function cardSummary({ account, movements, now, plans = [], minRate = 0.05, minFloorCents = 0 }) {
  const mine = movements.filter((m) => m.account_id === account.id && counts(m) && m.occurred_at >= (account.opening_date ?? -Infinity));
  const balance = (account.opening_balance_cents || 0) + mine.reduce((s, m) => s + signed(m), 0);
  const debtCents = Math.max(0, -balance);
  const out = { accountId: account.id, debtCents, balanceCents: balance, creditLimitCents: account.credit_limit_cents ?? null,
    availableCreditCents: account.credit_limit_cents != null ? Math.max(0, account.credit_limit_cents - debtCents) : null,
    limitCommittedCents: debtCents };
  const myPlans = plans.filter((p) => p.account_id === account.id);
  const msi = myPlans.map((p) => installmentStatus(p, account, now));
  out.msi = { plans: msi, pendingCents: msi.reduce((s, x) => s + x.pendingCents, 0), pendingCount: msi.reduce((s, x) => s + x.pendingCount, 0),
    nextMonthlyCents: msi.reduce((s, x) => s + (x.next ? x.monthlyCents : 0), 0) };
  if (!account.statement_day || !account.payment_due_day) return { ...out, cycle: null };
  const { prevCut, lastCut, nextCut } = cutDates(account.statement_day, now);
  const cutEnd = addLocalDays(lastCut, 1);
  const balAtCut = (account.opening_balance_cents || 0) + mine.filter((m) => m.occurred_at < cutEnd).reduce((s, m) => s + signed(m), 0);
  // Mensualidades MSI aún no facturadas a ese corte no forman parte del estado de cuenta (pero sí del límite).
  const unbilledAtCut = myPlans.filter((p) => p.start_date < cutEnd).reduce((s, p) => s + installmentSchedule(p, account).filter((i) => i.cutDate > lastCut).reduce((a, i) => a + i.amountCents, 0), 0);
  const statementCents = Math.max(0, -balAtCut - unbilledAtCut);
  const paidAfterCut = mine.filter((m) => m.direction === 'in' && m.kind === 'card_payment' && m.occurred_at >= cutEnd).reduce((s, m) => s + m.amount_cents, 0);
  const noInterest = Math.max(0, statementCents - paidAfterCut);
  const dueDate = dueDateAfterCut(lastCut, account.payment_due_day);
  return { ...out, cycle: {
    prevCut, lastCut, nextCut, dueDate, daysToDue: daysBetween(now, dueDate), overdue: noInterest > 0 && startOfLocalDay(now) > dueDate,
    nextDueDate: dueDateAfterCut(nextCut, account.payment_due_day),
    statementCents, paidAfterCutCents: paidAfterCut, noInterestPaymentCents: noInterest,
    minPaymentCents: noInterest > 0 ? Math.min(noInterest, Math.max(minFloorCents, Math.ceil(minRate * statementCents))) : 0,
  } };
}
/** Pagos de tarjeta pendientes como compromisos informativos (no restan del "queda": ya son gasto contado). */
export function cardPaymentCommitments(summaries, range) {
  return summaries.filter((s) => s.cycle && s.cycle.noInterestPaymentCents > 0 && s.cycle.dueDate < range.end)
    .map((s) => ({ kind: 'card_payment', accountId: s.accountId, dueAt: s.cycle.dueDate, amount_cents: s.cycle.noInterestPaymentCents, countsAgainstBudget: false }));
}
