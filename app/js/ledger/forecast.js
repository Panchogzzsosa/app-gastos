// Proyección de saldo disponible a 30/60/90 días. Puro.
// Con tarjeta de crédito, un cargo no sale del efectivo hasta la fecha de pago; por eso los eventos
// ligados a una cuenta de crédito se trasladan a la fecha límite de su corte (sin doble conteo con el
// pago del estado ya emitido, que se pasa aparte en `cardPayments`).
import { addLocalDays, startOfLocalDay } from './time.js';
import { dueDateForCharge } from './cards.js';
import { installmentSchedule } from './cards.js';
import { upcomingCharges } from './recurring.js';

/**
 * @param {object} p
 * @param {number} p.startBalanceCents saldo disponible hoy (efectivo+débito+cheques)
 * @param {number} p.now
 * @param {number[]} [p.horizons] días, por omisión [30,60,90]
 * @param {Array} [p.recurring] salida de detectRecurring (gastos)
 * @param {Array<{amountCents:number, nextAt:number, period:string}>} [p.recurringIncome]
 * @param {Array<{dueAt:number, amountCents:number, label?:string}>} [p.cardPayments] pagos de estados ya emitidos
 * @param {Array} [p.plans] planes MSI (mensualidades futuras facturadas → pago en su fecha límite)
 * @param {Array} [p.accounts]
 */
export function forecastBalance({ startBalanceCents, now, horizons = [30, 60, 90], recurring = [], recurringIncome = [], cardPayments = [], plans = [], accounts = [] }) {
  const today = startOfLocalDay(now);
  const maxH = Math.max(...horizons), end = addLocalDays(today, maxH + 1);
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const events = [];
  for (const c of upcomingCharges(recurring, today, addLocalDays(end, 120))) {
    const a = c.accountId != null ? acc.get(c.accountId) : null;
    const at = a && a.kind === 'credit' && a.statement_day && a.payment_due_day ? dueDateForCharge(a, c.dueAt) : c.dueAt;
    events.push({ at, delta: -c.amount_cents, label: c.merchantNorm, kind: 'recurring' });
  }
  for (const r of recurringIncome) for (const c of upcomingCharges([{ ...r, merchantNorm: r.label ?? 'ingreso' }], today, end)) events.push({ at: c.dueAt, delta: r.amountCents, label: r.label ?? 'ingreso', kind: 'income' });
  for (const p of cardPayments) events.push({ at: p.dueAt, delta: -p.amountCents, label: p.label ?? 'pago de tarjeta', kind: 'card_payment' });
  for (const plan of plans) {
    const a = acc.get(plan.account_id);
    if (!a || !a.statement_day || !a.payment_due_day) continue;
    for (const i of installmentSchedule(plan, a)) if (i.cutDate > today) events.push({ at: i.dueDate, delta: -i.amountCents, label: plan.merchant ?? 'MSI', kind: 'msi' });
  }
  const inWindow = events.filter((e) => e.at >= today && e.at < end).sort((a, b) => a.at - b.at);
  const result = horizons.map((h) => {
    const limit = addLocalDays(today, h + 1); // incluye el día h
    const evs = inWindow.filter((e) => e.at < limit);
    let bal = startBalanceCents, min = { balanceCents: startBalanceCents, at: today };
    for (const e of evs) { bal += e.delta; if (bal < min.balanceCents) min = { balanceCents: bal, at: e.at }; }
    return { days: h, projectedCents: bal, minBalanceCents: min.balanceCents, minAt: min.at, goesNegative: min.balanceCents < 0, events: evs };
  });
  return { startBalanceCents, horizons: result };
}
