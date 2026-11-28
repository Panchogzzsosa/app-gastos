// Formato 1. título "Compra con TDD"
// "Compra con TDD en EBANX 1*SHEIN1 $184.71 24 noviembre 10:43h"
import { BBVA_PACKAGES } from './config.js';
import { stripAccents, parseMonth, inferYearDate, localToEpoch } from './normalizer.js';
import { getContents, safeCents, buildCandidate, canHandleWith } from './common.js';

const PREFIX = /^compra con (?:tdd|tdc)\b/i;
const RE = new RegExp(
  '^compra con (tdd|tdc)\\s{1,3}en\\s{1,3}(.{1,120}?)\\s{1,3}\\$\\s?(\\d[\\d,]{0,14}(?:\\.\\d{1,2})?)' +
  '\\s{1,3}(\\d{1,2})\\s{1,3}(?:de\\s{1,3})?([a-z.]{3,12})(?:\\s{1,3}(?:de\\s{1,3})?(\\d{4}))?' +
  ',?\\s{1,3}(\\d{1,2}):(\\d{2})\\s{0,3}h(?:rs?)?\\.?$', 'i');

const parser = {
  id: 'bbva.compra_tdd', version: 1, packages: BBVA_PACKAGES,
  canHandle(raw) { return canHandleWith(raw, this.packages, PREFIX); },
  parse(raw) {
    if (!this.canHandle(raw)) return null;
    for (const text of getContents(raw)) {
      const m = RE.exec(text);
      if (!m) continue;
      const cents = safeCents(m[3]);
      const month = parseMonth(stripAccents(m[5]));
      if (cents === null || !month) continue;
      const time = { day: +m[4], month, hour: +m[7], minute: +m[8] };
      let occurred, dateConfidence;
      if (m[6]) {
        occurred = localToEpoch(+m[6], month, time.day, time.hour, time.minute);
        dateConfidence = 'high';
      } else {
        const r = inferYearDate(time, raw.post_time);
        occurred = r && r.occurredAt; dateConfidence = r && r.dateConfidence;
      }
      if (occurred === null || occurred === undefined) continue;
      return buildCandidate({
        parser: this, raw, kind: 'CARGO_TARJETA', direction: 'out', amountCents: cents,
        merchantRaw: m[2], occurredAt: occurred, dateConfidence,
      });
    }
    return null;
  },
};
export default parser;
