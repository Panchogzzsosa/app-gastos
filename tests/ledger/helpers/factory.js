import { localMidnight } from '../../../app/js/ledger/time.js';

/** Epoch ms para una fecha/hora LOCAL (America/Mexico_City). */
export const at = (y, m, d, h = 12, min = 0) => localMidnight(y, m, d) + (h * 60 + min) * 60000;
let seq = 0;
export const resetSeq = () => { seq = 0; };
export function mv(over = {}) {
  return { id: ++seq, kind: 'expense', status: 'confirmed', account_id: 1, direction: 'out', amount_cents: 10000, category_id: null, merchant_norm: null,
    occurred_at: at(2026, 11, 10), income_type: null, is_saving: 0, transfer_group_id: null, refund_of: null, has_splits: 0, ...over };
}
export const acct = (over = {}) => ({ id: 1, kind: 'debit', opening_balance_cents: 0, opening_date: 0, archived: 0, ...over });
// PRNG con semilla fija (mulberry32) para pruebas de propiedades.
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const NOV = { start: at(2026, 11, 1, 0), end: at(2026, 12, 1, 0) };
