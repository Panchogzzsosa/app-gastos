// Simulador de deudas (avalancha / bola de nieve) y costo de pagar solo el mínimo.
// Convención: tasa nominal mensual = anual / 12 (el CAT es solo informativo).

/**
 * debt: { id, name?, balanceCents, aprAnnual (0.45 = 45 %), minPaymentCents? , minRate?, minFloorCents? }
 * Mínimo = fijo si `minPaymentCents`; si no, max(piso, tasa × saldo) + interés del mes. Acotado a saldo + interés.
 */
export function monthlyMinimum(debt, balance, interest) {
  const owed = balance + interest;
  const fixed = debt.minPaymentCents != null ? debt.minPaymentCents : Math.max(debt.minFloorCents || 0, Math.ceil((debt.minRate ?? 0.02) * balance) + interest);
  return Math.min(owed, fixed);
}
const interestOf = (balance, apr) => Math.round((balance * apr) / 12);

/** Cuánto cuesta pagar solo el mínimo de una deuda. */
export function minimumOnlyCost(debt, { maxMonths = 1200 } = {}) {
  let bal = debt.balanceCents, months = 0, interestTotal = 0, paid = 0;
  while (bal > 0 && months < maxMonths) {
    const i = interestOf(bal, debt.aprAnnual), pay = monthlyMinimum(debt, bal, i);
    if (pay <= i && pay < bal + i) return { neverPaidOff: true, months: null, totalInterestCents: null, totalPaidCents: null };
    bal = bal + i - pay; interestTotal += i; paid += pay; months++;
  }
  return bal > 0 ? { neverPaidOff: true, months: null, totalInterestCents: null, totalPaidCents: null } : { neverPaidOff: false, months, totalInterestCents: interestTotal, totalPaidCents: paid };
}
const ORDER = {
  avalanche: (a, b) => b.aprAnnual - a.aprAnnual || a.balanceCents - b.balanceCents || String(a.id).localeCompare(String(b.id)),
  snowball: (a, b) => a.balanceCents - b.balanceCents || b.aprAnnual - a.aprAnnual || String(a.id).localeCompare(String(b.id)),
};
/**
 * Con presupuesto mensual fijo: cada mes se pagan los mínimos y el sobrante va a la deuda prioritaria;
 * al liquidar una deuda, su mínimo se "rueda" a la siguiente.
 */
export function simulatePayoff({ debts, monthlyBudgetCents, strategy = 'avalanche', maxMonths = 1200 }) {
  const cmp = ORDER[strategy];
  if (!cmp) throw new RangeError(`estrategia desconocida: ${strategy}`);
  const state = debts.map((d) => ({ ...d, bal: d.balanceCents })).sort(cmp);
  const paidOffAt = {};
  let months = 0, interestTotal = 0, paidTotal = 0;
  while (state.some((d) => d.bal > 0) && months < maxMonths) {
    months++;
    let budget = monthlyBudgetCents;
    const interests = state.map((d) => (d.bal > 0 ? interestOf(d.bal, d.aprAnnual) : 0));
    const mins = state.map((d, i) => (d.bal > 0 ? monthlyMinimum(d, d.bal, interests[i]) : 0));
    const minSum = mins.reduce((a, b) => a + b, 0);
    if (months === 1 && minSum > monthlyBudgetCents) return { feasible: false, reason: 'budget_below_minimums', minimumsCents: minSum, months: null };
    state.forEach((d, i) => { d.bal += interests[i]; interestTotal += interests[i]; });
    state.forEach((d, i) => { const pay = Math.min(mins[i], d.bal); d.bal -= pay; budget -= pay; paidTotal += pay; });
    for (const d of state) { // sobrante a la deuda prioritaria, en orden
      if (budget <= 0) break;
      if (d.bal <= 0) continue;
      const pay = Math.min(budget, d.bal); d.bal -= pay; budget -= pay; paidTotal += pay;
    }
    for (const d of state) if (d.bal === 0 && paidOffAt[d.id] == null) paidOffAt[d.id] = months;
  }
  const done = state.every((d) => d.bal === 0);
  return { feasible: done, months: done ? months : null, totalInterestCents: interestTotal, totalPaidCents: paidTotal, paidOffAt, order: state.map((d) => d.id), remainingCents: state.reduce((s, d) => s + d.bal, 0) };
}
export function compareStrategies(args) {
  const a = simulatePayoff({ ...args, strategy: 'avalanche' }), s = simulatePayoff({ ...args, strategy: 'snowball' });
  return { avalanche: a, snowball: s, interestSavedByAvalancheCents: a.feasible && s.feasible ? s.totalInterestCents - a.totalInterestCents : null };
}
