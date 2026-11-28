// Parser de último recurso: palabra clave financiera + UN monto. Confianza máx 0.45, siempre revisión.
// Jamás produce candidato sin monto, ni con varios montos distintos (no se elige el primero a ciegas).
import { BBVA_PACKAGES, isAllowedPackage } from './config.js';
import { stripAccents, extractAccount } from './normalizer.js';
import { getContents, safeCents, buildCandidate, AMOUNT_SRC, FALLBACK_MAX_CONFIDENCE } from './common.js';

const KEYWORDS = /\b(cargo|compra|pago|retiro|abono|deposito|transferencia|spei|recibiste|enviaste)\b/;
const IN_WORDS = /\b(abono|deposito|recibiste|recibido|te enviaron|te depositaron)\b/;

function guessKind(t) {
  const isIn = IN_WORDS.test(t);
  if (/\bretiro\b/.test(t)) return { kind: 'RETIRO_ATM', direction: 'out' };
  if (/\b(transferencia|spei)\b/.test(t)) return isIn ? { kind: 'TRANSFER_IN', direction: 'in' } : { kind: 'TRANSFER_OUT', direction: 'out' };
  if (/\bpago\b.{0,30}\b(tarjeta|tdc|credito)\b/.test(t)) return { kind: 'PAGO_TDC', direction: 'out' };
  if (isIn) return { kind: 'ABONO', direction: 'in' };
  return { kind: 'DESCONOCIDO', direction: 'out' };
}

const parser = {
  id: 'bbva.fallback', version: 1, packages: BBVA_PACKAGES,
  canHandle(raw) { return !!raw && isAllowedPackage(raw.package); },
  parse(raw) {
    if (!this.canHandle(raw)) return null;
    const text = getContents(raw).at(-1) ?? '';
    const norm = stripAccents(text).toLowerCase();
    if (!KEYWORDS.test(norm)) return null;
    const amounts = new Set();
    for (const m of text.matchAll(new RegExp(AMOUNT_SRC, 'g'))) {
      const c = safeCents(m[1]);
      if (c !== null) amounts.add(c);
    }
    if (amounts.size !== 1) return null;
    const [cents] = amounts;
    const { kind, direction } = guessKind(norm);
    return buildCandidate({
      parser: this, raw, kind, direction, amountCents: cents, account: extractAccount(text),
      features: { genericAmountOnly: true, kindAmbiguous: kind === 'DESCONOCIDO', cap: FALLBACK_MAX_CONFIDENCE },
    });
  },
};
export default parser;
