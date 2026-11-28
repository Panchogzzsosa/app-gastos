// Metas de ahorro. El interés compuesto (anual/12 mensual) es solo una PROYECCIÓN, nunca un movimiento.
import { addMonths, startOfLocalDay } from './time.js';

const monthlyRate = (annual) => (annual > 0 ? annual / 12 : 0);
/** Meses (≥1) entre dos fechas, redondeando hacia arriba por mes cumplido. */
export function monthsUntil(now, deadline) {
  let n = 0;
  const end = startOfLocalDay(deadline);
  while (addMonths(now, n) < end && n < 1200) n++;
  return Math.max(1, n);
}
/** Aporte mensual sugerido para llegar a `targetCents` en `months` (aporte al final de cada mes). */
export function suggestedContribution({ targetCents, currentCents = 0, months, annualRate = 0 }) {
  if (!(months >= 1)) throw new RangeError('months debe ser ≥ 1');
  const r = monthlyRate(annualRate);
  const grown = r ? currentCents * (1 + r) ** months : currentCents;
  const need = targetCents - grown;
  if (need <= 0) return 0;
  const pmt = r ? (need * r) / ((1 + r) ** months - 1) : need / months;
  return Math.ceil(pmt - 1e-9);
}
/** Cuántos meses y qué fecha para alcanzar la meta aportando `monthlyCents` al mes (simulación mes a mes en centavos). */
export function estimateCompletion({ targetCents, currentCents = 0, monthlyCents, annualRate = 0, now, maxMonths = 1200 }) {
  if (currentCents >= targetCents) return { months: 0, date: now ?? null, finalCents: currentCents, interestCents: 0 };
  if (!(monthlyCents > 0) && !(annualRate > 0 && currentCents > 0)) return null;
  const r = monthlyRate(annualRate);
  let bal = currentCents, interest = 0;
  for (let m = 1; m <= maxMonths; m++) {
    const i = Math.round(bal * r);
    bal += i + (monthlyCents || 0); interest += i;
    if (bal >= targetCents) return { months: m, date: now == null ? null : addMonths(now, m), finalCents: bal, interestCents: interest };
  }
  return null;
}
export function goalProgress({ targetCents, currentCents }) {
  return { percent: targetCents > 0 ? Math.min(100, Math.round((currentCents / targetCents) * 1000) / 10) : 0, remainingCents: Math.max(0, targetCents - currentCents) };
}
