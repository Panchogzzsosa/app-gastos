import { counts } from './semantics.js';

export const signed = (m) => (m.direction === 'in' ? m.amount_cents : -m.amount_cents);

/** Saldo = apertura + Σ(in) − Σ(out) de movimientos que cuentan, de la cuenta y desde la apertura. */
export function accountBalance(account, movements) {
  let bal = account.opening_balance_cents || 0;
  for (const m of movements) {
    if (m.account_id !== account.id || !counts(m)) continue;
    if (m.occurred_at < (account.opening_date ?? -Infinity)) continue;
    bal += signed(m);
  }
  return bal;
}
const LIQUID = new Set(['cash', 'debit', 'checking']);
/** Saldos por cuenta + agregados: disponible (efectivo/débito/cheques), ahorro, deuda de crédito. */
export function balanceSheet(accounts, movements) {
  const rows = accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, kind: a.kind, balanceCents: accountBalance(a, movements) }));
  const sum = (f) => rows.filter(f).reduce((s, r) => s + r.balanceCents, 0);
  return {
    rows,
    disponibleCents: sum((r) => LIQUID.has(r.kind)),
    ahorroCents: sum((r) => r.kind === 'savings'),
    inversionCents: sum((r) => r.kind === 'investment'),
    deudaCreditoCents: -sum((r) => r.kind === 'credit'),
  };
}
