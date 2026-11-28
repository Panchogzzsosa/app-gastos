// Registro de parsers. parseRaw(raw) -> {candidate, parserId} | {candidate:null, reason}
// reason: invalid_raw | package_not_allowed | redacted | sensitive | empty | unparsed
import { isAllowedPackage } from './config.js';
import { isSensitive } from './sensitive.js';
import { hasContent } from './common.js';
import tdd from './bbva_compra_tdd.js';
import cuenta from './bbva_cargo_cuenta.js';
import abono from './bbva_abono.js';
import fallback from './bbva_fallback.js';

// Orden por especificidad; el fallback va siempre al final.
export const parsers = Object.freeze([tdd, cuenta, abono, fallback]);

export function parseRaw(raw) {
  if (!raw || typeof raw !== 'object' || !Number.isFinite(raw.post_time)) return { candidate: null, reason: 'invalid_raw' };
  if (!isAllowedPackage(raw.package)) return { candidate: null, reason: 'package_not_allowed' };
  if (raw.redacted && raw.redacted !== '0') return { candidate: null, reason: 'redacted' };
  if (isSensitive(raw)) return { candidate: null, reason: 'sensitive' };
  if (!hasContent(raw)) return { candidate: null, reason: 'empty' };
  for (const p of parsers) {
    try {
      if (!p.canHandle(raw)) continue;
      const candidate = p.parse(raw);
      if (candidate) return { candidate, parserId: p.id };
    } catch {
      // un parser defectuoso nunca debe tumbar el procesamiento: se pasa al siguiente
    }
  }
  return { candidate: null, reason: 'unparsed' };
}

export { isSensitive };
