// Gastos inusuales por categoría con mediana y MAD (robusto ante atípicos). Puro.
import { spendParts } from './semantics.js';

export const median = (xs) => { const s = [...xs].sort((a, b) => a - b), n = s.length; if (!n) return 0; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
export const mad = (xs, med = median(xs)) => median(xs.map((x) => Math.abs(x - med)));

/**
 * Compara cada gasto de `range` contra el historial de su categoría (movimientos fuera de ese rango + los demás del rango).
 * Marca si z modificado = 0.6745·(x−mediana)/MAD > umbral (3.5) y supera `minAmountCents`.
 * Con MAD = 0 (montos casi idénticos) exige > `madZeroFactor`×mediana.
 */
export function detectAnomalies({ movements, range, threshold = 3.5, minSamples = 5, minAmountCents = 20000, madZeroFactor = 3 }) {
  const byCat = new Map();
  for (const m of movements) for (const p of spendParts(m)) if (p.cents > 0) {
    const key = p.category_id ?? 'none';
    (byCat.get(key) || byCat.set(key, []).get(key)).push({ m, cents: p.cents });
  }
  const out = [];
  for (const [cat, items] of byCat) {
    const inR = items.filter((x) => x.m.occurred_at >= range.start && x.m.occurred_at < range.end);
    for (const it of inR) {
      const base = items.filter((x) => x !== it).map((x) => x.cents);
      if (base.length < minSamples || it.cents < minAmountCents) continue;
      const med = median(base), d = mad(base, med);
      const score = d > 0 ? (0.6745 * (it.cents - med)) / d : (it.cents > med * madZeroFactor ? Infinity : 0);
      if (score > threshold) out.push({ movementId: it.m.id, categoryId: cat === 'none' ? null : cat, amountCents: it.cents, medianCents: Math.round(med), madCents: Math.round(d),
        score: Number.isFinite(score) ? Math.round(score * 10) / 10 : null, reason: `Es ${(it.cents / Math.max(med, 1)).toFixed(1)}× lo habitual en esta categoría` });
    }
  }
  return out.sort((a, b) => b.amountCents - a.amountCents);
}
