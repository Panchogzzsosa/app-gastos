// "Borrar todos mis datos": vacía las tablas de JS en UNA transacción y vuelve a sembrar lo mínimo
// (categorías, ajustes por omisión y la cuenta Efectivo) para que la app vuelva a la bienvenida.
import { DELETE_ORDER } from './spec.js';
import { up as coreSeed } from '../db/migrations/0001_core.js';

/** Frase que el usuario debe escribir para confirmar. */
export const WIPE_PHRASE = 'BORRAR';

function seedStatements() {
  return coreSeed().filter((s) => typeof s === 'object' && /^INSERT\b/i.test(s.sql));
}

/**
 * Borra los datos de JS (atómico). Si el puente nativo ofrece `wipeNativeData()` (avisos crudos, eventos,
 * respaldos locales, preferencias), se llama después; su resultado se informa aparte.
 * -> { jsWiped: true, nativeWiped: true | false | null }  (null = el puente no lo ofrece)
 */
export async function wipeAllData(db, { native = null } = {}) {
  await db.transaction([...DELETE_ORDER.map((t) => ({ sql: `DELETE FROM ${t}`, params: [] })), ...seedStatements()]);
  let nativeWiped = null;
  if (native && typeof native.wipeNativeData === 'function') {
    try {
      const r = native.wipeNativeData();
      const res = typeof r === 'string' ? JSON.parse(r) : r;
      nativeWiped = Boolean(res && res.ok);
    } catch {
      nativeWiped = false;
    }
  }
  return { jsWiped: true, nativeWiped };
}
