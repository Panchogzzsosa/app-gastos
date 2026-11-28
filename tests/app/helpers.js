// Ayudantes de pruebas de la capa de la app.
import { readFileSync } from 'node:fs';
import { makeTestDb } from '../helpers/testdb.js';
import { createServices } from '../../app/js/app/services.js';
import { localMidnight } from '../../app/js/ledger/time.js';

/** Epoch ms de una fecha/hora local (America/Mexico_City). */
export const at = (y, m, d, h = 12, min = 0) => localMidnight(y, m, d) + (h * 60 + min) * 60000;
export const NOW = at(2026, 11, 27, 12, 0);

/** Los 3 avisos reales de docs/research/02-automatizacion.md (fixtures 01..03). */
export function realNotices() {
  return ['01_compra_tdd_real', '02_cargo_cuenta_real', '03_abono_real'].map((n) => {
    const { raw } = JSON.parse(readFileSync(new URL(`../fixtures/bbva/${n}.json`, import.meta.url), 'utf8'));
    const { id, ...rest } = raw;
    return rest;
  });
}

export async function setup({ native = null } = {}) {
  const t = await makeTestDb();
  const svc = createServices(t.db, { native, clock: () => NOW });
  return { ...t, svc };
}
export async function seedRealNotices(t) {
  for (const r of realNotices()) t.insertRaw(r);
}
export async function addBbva(t, last4 = '1428') {
  return t.svc.setupAccounts([{ name: 'BBVA débito', kind: 'debit', bank: 'bbva', last4, balanceCents: 500000 }], { now: NOW - 10 * 86400000 });
}
