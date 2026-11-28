// Dedupe semántica (docs/contracts/parser.md §Dedupe). Pura.
// "Aviso aviso" = { id?, kind, kinds?, accountId, amountCents, direction, merchantNorm, occurredAt, dateConfidence?, source? }
// `kinds` (opcional) = tipos de TODOS los avisos ya fusionados en ese movimiento.
import { MIN_MS } from './time.js';

export const DEDUPE_DEFAULTS = Object.freeze({
  mergeWindowMs: 10 * MIN_MS,
  noMerchantWindowMs: 2 * MIN_MS,
  compatiblePairs: [['CARGO_TARJETA', 'CARGO_CUENTA']],
});
const sameFamily = (a, b, pairs) => pairs.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
const PRECISION = { high: 3, medium: 2, low: 1 };

function merchantRelation(a, b) {
  if (!a || !b) return 'missing';
  if (a === b || a.includes(b) || b.includes(a)) return 'match';
  return 'conflict';
}
/** Convierte una fila de movements en aviso comparable (tipo desde las fuentes ya parseadas). */
export function noticeFromMovement(m, kinds = []) {
  return { id: m.id, kind: kinds[0] ?? null, kinds, accountId: m.account_id ?? null, amountCents: m.amount_cents, direction: m.direction,
    merchantNorm: m.merchant_norm ?? null, occurredAt: m.occurred_at, dateConfidence: m.date_confidence, source: m.source };
}

/**
 * @returns {{action:'merge'|'possible_duplicate'|'none', target?:object, targets?:object[], reason:string}}
 */
export function findDuplicate(candidate, existing, opts = {}) {
  const o = { ...DEDUPE_DEFAULTS, ...opts };
  const mergeable = [], doubtful = [];
  for (const e of existing) {
    if (e.amountCents !== candidate.amountCents || e.direction !== candidate.direction) continue;
    if (e.accountId != null && candidate.accountId != null && e.accountId !== candidate.accountId) continue;
    const dt = Math.abs(e.occurredAt - candidate.occurredAt);
    if (dt > o.mergeWindowMs) continue;
    if (e.source === 'manual') { doubtful.push(e); continue; } // registro manual previo: nunca fusionar a ciegas
    const kinds = e.kinds && e.kinds.length ? e.kinds : e.kind ? [e.kind] : [];
    if (kinds.length === 0 || kinds.includes(candidate.kind)) continue; // mismo tipo ⇒ hecho distinto (dos cafés)
    if (!kinds.every((k) => sameFamily(k, candidate.kind, o.compatiblePairs))) continue;
    const rel = merchantRelation(e.merchantNorm, candidate.merchantNorm);
    if (rel === 'match' && dt <= o.mergeWindowMs) mergeable.push(e);
    else if (dt <= o.noMerchantWindowMs) mergeable.push(e);
    else doubtful.push(e);
  }
  if (mergeable.length === 1 && doubtful.length === 0) return { action: 'merge', target: mergeable[0], reason: 'same_fact_other_notice' };
  if (mergeable.length + doubtful.length > 0) {
    return { action: 'possible_duplicate', targets: [...mergeable, ...doubtful], reason: mergeable.length > 1 ? 'ambiguous_match' : 'weak_match' };
  }
  return { action: 'none', reason: 'no_match' };
}

/** Campos resultantes de fusionar: comercio del primero, hora más precisa, cuenta si faltaba. */
export function mergeFields(existing, candidate) {
  const better = (PRECISION[candidate.dateConfidence] || 0) > (PRECISION[existing.dateConfidence] || 0);
  return {
    merchantNorm: existing.merchantNorm ?? candidate.merchantNorm ?? null,
    occurredAt: better ? candidate.occurredAt : existing.occurredAt,
    dateConfidence: better ? candidate.dateConfidence : existing.dateConfidence,
    accountId: existing.accountId ?? candidate.accountId ?? null,
  };
}
