// Cálculo del Inicio ("cuánto me queda"). Función pura: recibe objetos planos, devuelve objetos planos.
import { balanceSheet } from './balances.js';
import { DAY_MS, dayRange, inRange, startOfLocalDay } from './time.js';
import { incomeCents, isUnclassifiedIncome, savedCents, spendByCategory, spendSigned, sumSpend } from './semantics.js';

/** Días restantes del rango contando hoy (≥ 1 siempre: nunca divide entre cero). */
export function daysRemaining(range, now) {
  const today = startOfLocalDay(now);
  if (today < range.start) return Math.max(1, Math.ceil((range.end - range.start) / DAY_MS));
  return Math.max(1, Math.ceil((range.end - today) / DAY_MS));
}
/** Tope efectivo: explícito, o ingreso esperado − meta de ahorro; null si no hay base. */
export function effectiveCap({ capCents, expectedIncomeCents, savingsGoalCents }) {
  if (Number.isSafeInteger(capCents)) return capCents;
  if (Number.isSafeInteger(expectedIncomeCents)) return Math.max(0, expectedIncomeCents - (savingsGoalCents || 0));
  return null;
}

/**
 * @param {object} p
 * @param {{start:number,end:number}} p.range mes en epoch ms [start,end), calculado fuera
 * @param {number} p.now
 * @param {Array} p.movements movimientos (al menos los del mes; los demás sirven para saldos)
 * @param {Array} [p.accounts]
 * @param {Array<{amount_cents:number, countsAgainstBudget?:boolean}>} [p.commitments] próximos (recurrentes, MSI, pagos)
 */
export function computeHomeSummary({ range, now, capCents, expectedIncomeCents, savingsGoalCents, movements = [], spendMovements, accounts = [], commitments = [] }) {
  const month = movements.filter((m) => inRange(m.occurred_at, range));
  // `spendMovements`: lista ya ajustada por modo MSI (cards.applyInstallmentModes); por omisión, los movimientos.
  const spendMonth = (spendMovements ?? movements).filter((m) => inRange(m.occurred_at, range));
  const gastadoCents = Math.max(0, sumSpend(spendMonth));
  const tope = effectiveCap({ capCents, expectedIncomeCents, savingsGoalCents });
  const comprometidoProximoCents = commitments
    .filter((c) => c.countsAgainstBudget !== false).reduce((s, c) => s + c.amount_cents, 0);
  const pagosProximosCents = commitments.reduce((s, c) => s + c.amount_cents, 0);
  const dias = daysRemaining(range, now);
  const quedaSinComprometerCents = tope == null ? null : tope - gastadoCents;
  const quedaCents = tope == null ? null : tope - gastadoCents - comprometidoProximoCents;
  const ritmo = (q) => (q == null ? null : Math.floor(Math.max(0, q) / dias));
  const hoy = dayRange(now);
  const hoyMovs = spendMonth.filter((m) => inRange(m.occurred_at, hoy));
  const sinCat = spendMonth.filter((m) => spendSigned(m) > 0 && !(m.splits && m.splits.length) && m.category_id == null);
  const sinClasificar = movements.filter((m) => inRange(m.occurred_at, range) && isUnclassifiedIncome(m));
  const sheet = balanceSheet(accounts, movements);
  return {
    gastadoCents,
    tope,
    comprometidoProximoCents,
    pagosProximosCents,
    quedaCents,
    quedaSinComprometerCents,
    sobregirado: quedaCents != null && quedaCents < 0,
    diasRestantes: dias,
    ritmoDiarioCents: ritmo(quedaCents),
    ritmoSinComprometerCents: ritmo(quedaSinComprometerCents),
    porcentajeUsado: tope > 0 ? Math.round((gastadoCents / tope) * 1000) / 10 : null,
    ingresosDelMes: month.reduce((s, m) => s + incomeCents(m), 0),
    porClasificar: { count: sinClasificar.length, totalCents: sinClasificar.reduce((s, m) => s + m.amount_cents, 0) },
    ahorradoCents: savedCents(month),
    saldoDisponible: sheet.disponibleCents,
    saldoAhorroCents: sheet.ahorroCents,
    gastosDeHoy: Math.max(0, sumSpend(hoyMovs)),
    sinCategoria: { count: sinCat.length, totalCents: sinCat.reduce((s, m) => s + spendSigned(m), 0) },
    gastoPorCategoria: Object.fromEntries([...spendByCategory(spendMonth)].map(([k, v]) => [k ?? 'none', v])),
  };
}
