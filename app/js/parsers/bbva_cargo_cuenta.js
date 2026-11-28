// Formato 2. título "Aviso de cargo en tu cuenta"
// "Tienes un cargo a tu cuenta *1428 de $1,500.00. Esta información te ayuda ... Abre para más detalles. 23 de noviembre de 2026, 17:42 h"
import { BBVA_PACKAGES } from './config.js';
import { extractAccount } from './normalizer.js';
import { getContents, safeCents, buildCandidate, canHandleWith, findFullDate, AMOUNT_SRC } from './common.js';

const PREFIX = /^tienes un cargo a tu cuenta\b/i;
const RE = new RegExp(`^tienes un cargo a tu cuenta (\\*\\s?\\d{4,6})(?!\\d) de ${AMOUNT_SRC}\\.?(.{0,3000})$`, 'i');

const parser = {
  id: 'bbva.cargo_cuenta', version: 1, packages: BBVA_PACKAGES,
  canHandle(raw) { return canHandleWith(raw, this.packages, PREFIX); },
  parse(raw) {
    if (!this.canHandle(raw)) return null;
    for (const text of getContents(raw)) {
      const m = RE.exec(text);
      if (!m) continue;
      const cents = safeCents(m[2]);
      if (cents === null) continue;
      const occurredAt = findFullDate(m[3]);
      return buildCandidate({
        parser: this, raw, kind: 'CARGO_CUENTA', direction: 'out', amountCents: cents,
        account: extractAccount(m[1]), occurredAt, dateConfidence: 'high',
      });
    }
    return null;
  },
};
export default parser;
