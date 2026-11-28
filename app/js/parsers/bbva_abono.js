// Formato 3. título "BBVA"
// "Abono a tu cuenta *51428 de $500.00"  (sin fecha: se usa post_time, dateConfidence 'medium')
import { BBVA_PACKAGES } from './config.js';
import { extractAccount } from './normalizer.js';
import { getContents, safeCents, buildCandidate, canHandleWith, findFullDate, AMOUNT_SRC } from './common.js';

const PREFIX = /^abono a tu cuenta\b/i;
const RE = new RegExp(`^abono a tu cuenta (\\*\\s?\\d{4,6})(?!\\d) de ${AMOUNT_SRC}\\.?(.{0,3000})$`, 'i');

const parser = {
  id: 'bbva.abono', version: 1, packages: BBVA_PACKAGES,
  canHandle(raw) { return canHandleWith(raw, this.packages, PREFIX); },
  parse(raw) {
    if (!this.canHandle(raw)) return null;
    for (const text of getContents(raw)) {
      const m = RE.exec(text);
      if (!m) continue;
      const cents = safeCents(m[2]);
      if (cents === null) continue;
      return buildCandidate({
        parser: this, raw, kind: 'ABONO', direction: 'in', amountCents: cents,
        account: extractAccount(m[1]), occurredAt: findFullDate(m[3]), dateConfidence: 'high',
      });
    }
    return null;
  },
};
export default parser;
