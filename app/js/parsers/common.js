// Utilidades compartidas por los parsers BBVA (puras).
import { parseAmountToCents } from '../core/money.js';
import {
  normalizeText, stripAccents, stripTrailer, parseMonth, localToEpoch, normalizeMerchant,
} from './normalizer.js';
import { scoreConfidence, FALLBACK_MAX_CONFIDENCE } from './confidence.js';
import { isAllowedPackage } from './config.js';

// Monto "$1,500.00" / "$ 184.71" / "$500". El grupo 1 es el número.
export const AMOUNT_SRC = '\\$\\s?(\\d[\\d,]{0,14}(?:\\.\\d{1,2})?)';

export function safeCents(str) {
  try {
    const c = parseAmountToCents(str);
    return c > 0 ? c : null;
  } catch {
    return null;
  }
}

// Texto del aviso: el campo (big_text o text) con más contenido, ya normalizado y sin el sufijo
// "Esta información te ayuda…". Devuelve variantes a probar: el cuerpo y "título + cuerpo".
export function getContents(raw) {
  const title = normalizeText(raw.title);
  const a = stripTrailer(normalizeText(raw.big_text));
  const b = stripTrailer(normalizeText(raw.text));
  const body = a.length >= b.length ? a : b;
  const out = [];
  if (body) out.push(body);
  if (title && body) out.push(`${title} ${body}`);
  if (title && !body) out.push(title);
  return out;
}

export function hasContent(raw) {
  return getContents(raw).length > 0;
}

// Última fecha completa "23 de noviembre de 2026, 17:42 h" dentro del texto. Devuelve epoch o null.
const FULL_DATE_RE = /(\d{1,2}) de ([a-z.]{3,12}) de (\d{4}),?\s{0,3}(\d{1,2}):(\d{2})\s{0,3}h/g;
export function findFullDate(text) {
  const s = stripAccents(text).toLowerCase();
  let found = null;
  for (const m of s.matchAll(FULL_DATE_RE)) {
    const month = parseMonth(m[2]);
    if (!month) continue;
    const t = localToEpoch(+m[3], month, +m[1], +m[4], +m[5]);
    if (t !== null) found = t;
  }
  return found;
}

export function buildCandidate({
  parser, raw, kind, direction, amountCents, merchantRaw = null, account = {},
  occurredAt = null, dateConfidence = 'medium', features = {},
}) {
  const mRaw = merchantRaw ? String(merchantRaw).slice(0, 200).trim() || null : null;
  const dateFromPostTime = occurredAt === null;
  const dc = dateFromPostTime ? 'medium' : dateConfidence;
  const accountLast4 = account.accountLast4 ?? null;
  const fieldsMissing = [];
  if (!accountLast4) fieldsMissing.push('accountLast4');
  if (!mRaw) fieldsMissing.push('merchant');
  if (dateFromPostTime) fieldsMissing.push('occurredAt');
  const confidence = scoreConfidence({
    patternMatched: true, amountOk: true, dateConfidence: dc, dateFromPostTime,
    merchantPresent: !!mRaw, ...features,
  });
  return {
    bank: 'bbva', kind, direction, amountCents, currency: 'MXN',
    merchantRaw: mRaw, merchantNorm: mRaw ? normalizeMerchant(mRaw) : null,
    accountLast4, accountHintRaw: account.accountHintRaw ?? null,
    occurredAt: dateFromPostTime ? raw.post_time : occurredAt, dateConfidence: dc,
    capturedAt: raw.post_time,
    parserId: parser.id, parserVersion: parser.version, confidence, fieldsMissing,
  };
}

export function canHandleWith(raw, packages, re) {
  if (!raw || !packages.includes(raw.package) || !isAllowedPackage(raw.package)) return false;
  return getContents(raw).some((t) => re.test(t));
}
export { FALLBACK_MAX_CONFIDENCE };
