// Emparejado de transferencias propias, pagos de TDC, devoluciones y reversos. Puro: devuelve parches.
import { DAY_MS, MIN_MS } from './time.js';
import { counts } from './semantics.js';

const isCredit = (acc) => acc && acc.kind === 'credit';
const free = (m) => counts(m) || m.status === 'review';
const outEligible = (m) => m.direction === 'out' && !m.transfer_group_id && (m.kind === 'transfer' || m.kind === 'card_payment');
const inEligible = (m) => m.direction === 'in' && !m.transfer_group_id &&
  (m.kind === 'transfer' || m.kind === 'card_payment' || (m.kind === 'income' && m.income_type === 'unclassified'));

/**
 * Empareja pata de salida + pata de entrada entre cuentas propias (mismo monto, ±1 día).
 * Si la entrada es una cuenta de crédito el par es `card_payment` (reduce deuda, no es gasto).
 * Determinista e idempotente: lo ya agrupado se ignora. Empates ambiguos no se emparejan.
 * @returns {{pairs:Array, patches:Array<{id:number,changes:object}>, ambiguous:Array}}
 */
export function pairTransfers(movements, accounts, { windowMs = DAY_MS } = {}) {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const outs = movements.filter((m) => free(m) && outEligible(m)).sort((a, b) => a.occurred_at - b.occurred_at || a.id - b.id);
  const ins = movements.filter((m) => free(m) && inEligible(m));
  const used = new Set(), pairs = [], patches = [], ambiguous = [];
  for (const o of outs) {
    const cands = ins.filter((i) => !used.has(i.id) && i.amount_cents === o.amount_cents && i.account_id != null && o.account_id != null
      && i.account_id !== o.account_id && Math.abs(i.occurred_at - o.occurred_at) <= windowMs)
      .map((i) => ({ i, dt: Math.abs(i.occurred_at - o.occurred_at) })).sort((a, b) => a.dt - b.dt || a.i.id - b.i.id);
    if (!cands.length) continue;
    if (cands.length > 1 && cands[0].dt === cands[1].dt) { ambiguous.push({ outId: o.id, inIds: cands.filter((c) => c.dt === cands[0].dt).map((c) => c.i.id) }); continue; }
    const i = cands[0].i;
    used.add(i.id);
    const kind = isCredit(acc.get(i.account_id)) ? 'card_payment' : 'transfer';
    const groupId = `tg_${o.id}_${i.id}`;
    const saving = kind === 'transfer' && acc.get(i.account_id)?.kind === 'savings';
    const base = { kind, transfer_group_id: groupId, income_type: null, category_id: null, ...(o.status === 'review' || i.status === 'review' ? { status: 'confirmed' } : {}) };
    pairs.push({ groupId, outId: o.id, inId: i.id, kind, suggestSaving: saving });
    patches.push({ id: o.id, changes: { ...base } }, { id: i.id, changes: { ...base } });
  }
  return { pairs, patches, ambiguous };
}

/** Pata suelta de pago de TDC (aviso PAGO_TDC o destino de crédito conocido) → card_payment. */
export function classifyUnpairedLeg(m, accounts, noticeKind) {
  const a = accounts.find((x) => x.id === m.account_id);
  if (m.direction === 'out' && noticeKind === 'PAGO_TDC') return { kind: 'card_payment' };
  if (m.direction === 'in' && isCredit(a) && m.kind === 'income') return { kind: 'card_payment', income_type: null };
  return null;
}

/**
 * Devoluciones: abono sin clasificar (o refund) que iguala un gasto previo → kind 'refund' + refund_of.
 * Mismo comercio (o sin comercio y candidato único), misma cuenta, monto ≤ original − ya devuelto.
 */
export function linkRefunds(movements, { windowDays = 120 } = {}) {
  const expenses = movements.filter((m) => m.kind === 'expense' && m.direction === 'out' && counts(m));
  const refunded = new Map();
  for (const m of movements) if (m.kind === 'refund' && m.refund_of != null && counts(m)) refunded.set(m.refund_of, (refunded.get(m.refund_of) || 0) + m.amount_cents);
  const patches = [];
  const cands = movements.filter((m) => m.direction === 'in' && m.refund_of == null && m.status !== 'reversed' &&
    ((m.kind === 'income' && m.income_type === 'unclassified') || m.kind === 'refund')).sort((a, b) => a.occurred_at - b.occurred_at || a.id - b.id);
  for (const r of cands) {
    const pool = expenses.filter((e) => e.account_id === r.account_id && e.occurred_at < r.occurred_at &&
      r.occurred_at - e.occurred_at <= windowDays * DAY_MS && r.amount_cents <= e.amount_cents - (refunded.get(e.id) || 0));
    const sameMerchant = pool.filter((e) => r.merchant_norm && e.merchant_norm === r.merchant_norm);
    let target = null;
    if (sameMerchant.length) target = sameMerchant.sort((a, b) => b.occurred_at - a.occurred_at).find((e) => e.amount_cents === r.amount_cents) || sameMerchant.sort((a, b) => b.occurred_at - a.occurred_at)[0];
    else if (!r.merchant_norm) { const exact = pool.filter((e) => e.amount_cents === r.amount_cents); if (exact.length === 1) target = exact[0]; }
    if (!target) continue;
    refunded.set(target.id, (refunded.get(target.id) || 0) + r.amount_cents);
    patches.push({ id: r.id, changes: { kind: 'refund', refund_of: target.id, income_type: null, category_id: target.category_id ?? null, status: r.status === 'review' ? 'confirmed' : r.status } });
  }
  return patches;
}

/**
 * Reversos: cargo y abono casi inmediatos (≤ windowMs) del mismo monto y cuenta → ambos `reversed`
 * (el cargo no cuenta y el abono tampoco; neto cero). Un abono usado una vez no se reutiliza.
 */
export function detectReversals(movements, { windowMs = 10 * MIN_MS } = {}) {
  const outs = movements.filter((m) => m.direction === 'out' && m.kind === 'expense' && counts(m)).sort((a, b) => a.occurred_at - b.occurred_at);
  const ins = movements.filter((m) => m.direction === 'in' && m.refund_of == null && m.status !== 'reversed' &&
    (m.kind === 'refund' || (m.kind === 'income' && m.income_type === 'unclassified')));
  const used = new Set(), patches = [];
  for (const o of outs) {
    const i = ins.filter((x) => !used.has(x.id) && x.account_id === o.account_id && x.amount_cents === o.amount_cents &&
      x.occurred_at >= o.occurred_at && x.occurred_at - o.occurred_at <= windowMs).sort((a, b) => a.occurred_at - b.occurred_at)[0];
    if (!i) continue;
    used.add(i.id);
    patches.push({ id: o.id, changes: { status: 'reversed' } }, { id: i.id, changes: { status: 'reversed' } });
  }
  return patches;
}
