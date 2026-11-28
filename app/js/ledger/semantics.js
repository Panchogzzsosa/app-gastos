// Semántica contable obligatoria (docs/contracts/schema.md). Un solo lugar para decidir
// qué es gasto, ingreso o ahorro; el resto del ledger reutiliza estas funciones.
import { inRange } from './time.js';

const COUNTING = new Set(['confirmed', 'pending']);
/** ¿El movimiento afecta saldos y totales? (`review` y `reversed` no.) */
export const counts = (m) => COUNTING.has(m.status);
export const isTransferLike = (m) => m.kind === 'transfer' || m.kind === 'card_payment' || m.kind === 'adjustment';

/** Gasto con signo: expense suma, refund resta; transfer/card_payment/adjustment/is_saving = 0. */
export function spendSigned(m) {
  if (!counts(m) || m.is_saving) return 0;
  if (m.kind === 'expense') return m.amount_cents;
  if (m.kind === 'refund') return -m.amount_cents;
  return 0;
}
/** Partes por categoría del gasto con signo (respeta divisiones; Σ partes = total). */
export function spendParts(m) {
  const total = spendSigned(m);
  if (total === 0) return [];
  const sign = total < 0 ? -1 : 1;
  if (m.splits && m.splits.length) return m.splits.map((s) => ({ category_id: s.category_id ?? null, cents: sign * s.amount_cents }));
  return [{ category_id: m.category_id ?? null, cents: total }];
}
/** Ingreso real: solo income salary|other y estado que cuenta. loan/unclassified quedan fuera. */
export function incomeCents(m) {
  if (!counts(m) || m.kind !== 'income') return 0;
  return m.income_type === 'salary' || m.income_type === 'other' ? m.amount_cents : 0;
}
/** Abono por clasificar: visible en Inicio aunque su estado sea `review`. */
export const isUnclassifiedIncome = (m) =>
  m.kind === 'income' && m.income_type === 'unclassified' && m.status !== 'reversed';

/**
 * Ahorrado = transferencias is_saving. Por grupo de transferencia se cuenta una sola pata:
 * la de entrada si existe; si solo hay pata de salida (cuenta de ahorro no registrada), esa.
 */
export function savedCents(movements) {
  const groups = new Map();
  let total = 0;
  for (const m of movements) {
    if (!counts(m) || !m.is_saving || m.kind !== 'transfer') continue;
    if (!m.transfer_group_id) { if (m.direction === 'out') total += m.amount_cents; continue; }
    const g = groups.get(m.transfer_group_id) || {};
    g[m.direction] = (g[m.direction] || 0) + m.amount_cents;
    groups.set(m.transfer_group_id, g);
  }
  for (const g of groups.values()) total += g.in ?? g.out ?? 0;
  return total;
}
export const inPeriod = (movements, range) => movements.filter((m) => inRange(m.occurred_at, range));
export function sumSpend(movements) { return movements.reduce((a, m) => a + spendSigned(m), 0); }

/** Gasto por categoría (id → centavos) en un rango. null = sin categoría. */
export function spendByCategory(movements, range) {
  const out = new Map();
  for (const m of movements) {
    if (range && !inRange(m.occurred_at, range)) continue;
    for (const p of spendParts(m)) out.set(p.category_id, (out.get(p.category_id) || 0) + p.cents);
  }
  return out;
}
