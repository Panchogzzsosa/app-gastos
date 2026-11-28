// Puntaje de confianza (docs/research/02-automatizacion.md §3). Se calcula en centésimas enteras
// para evitar errores de coma flotante; el resultado es un número 0..1 con 2 decimales.
//
//   base 0.50 si el patrón del parser coincide completo (0 si no)
//   +0.15 monto parseado y > 0
//   +0.10 cuenta identificada Y mapeada a una cuenta del usuario (lo decide el procesador: accountMapped)
//   +0.10 fecha explícita (dateConfidence 'high') | +0.05 ('medium') | 0 ('low')
//   -0.10 fecha tomada de post_time (dateFromPostTime; sustituye al bono de fecha)
//   +0.10 comercio presente
//   +0.05 coincide con regla del usuario (ruleMatched)
//   -0.20 tipo ambiguo (kindAmbiguous)
//   -0.30 solo monto por heurística genérica (genericAmountOnly: parser fallback)
//   `cap` limita el máximo (fallback: 0.45).
export const THRESHOLD_CONFIRMED = 0.8; // >= : status 'confirmed'
export const THRESHOLD_PENDING = 0.5;   // >= y < 0.80: 'pending'; < 0.50: solo revisión
export const FALLBACK_MAX_CONFIDENCE = 0.45;

export const WEIGHTS = Object.freeze({
  base: 50, amount: 15, accountMapped: 10, dateHigh: 10, dateMedium: 5, dateFromPostTime: -10,
  merchant: 10, rule: 5, kindAmbiguous: -20, genericAmountOnly: -30,
});

export function scoreConfidence(f = {}) {
  const W = WEIGHTS;
  let s = f.patternMatched === false ? 0 : W.base;
  if (f.amountOk) s += W.amount;
  if (f.accountMapped) s += W.accountMapped;
  if (f.dateFromPostTime) s += W.dateFromPostTime;
  else if (f.dateConfidence === 'high') s += W.dateHigh;
  else if (f.dateConfidence === 'medium') s += W.dateMedium;
  if (f.merchantPresent) s += W.merchant;
  if (f.ruleMatched) s += W.rule;
  if (f.kindAmbiguous) s += W.kindAmbiguous;
  if (f.genericAmountOnly) s += W.genericAmountOnly;
  if (typeof f.cap === 'number') s = Math.min(s, Math.round(f.cap * 100));
  return Math.max(0, Math.min(100, s)) / 100;
}

// 'confirmed' | 'pending' | 'review' (<0.50: sin saldo, solo review_items)
export function classifyConfidence(score) {
  const c = Math.round(score * 100);
  if (c >= Math.round(THRESHOLD_CONFIRMED * 100)) return 'confirmed';
  if (c >= Math.round(THRESHOLD_PENDING * 100)) return 'pending';
  return 'review';
}
