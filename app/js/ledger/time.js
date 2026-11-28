// Fechas en zona de negocio America/Mexico_City. México no usa horario de verano
// desde oct-2022, así que la zona es UTC-6 fija; todo se calcula sin Intl para ser puro y determinista.
export const MX_OFFSET_MS = -6 * 3600000;
export const DAY_MS = 86400000;
export const MIN_MS = 60000;

export function localParts(ms) {
  const d = new Date(ms + MX_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay(), h: d.getUTCHours(), min: d.getUTCMinutes() };
}
/** Medianoche local (epoch ms) del día y/m/d; admite desbordes (d=0, m=13...). */
export function localMidnight(y, m, d) { return Date.UTC(y, m - 1, d) - MX_OFFSET_MS; }
export function startOfLocalDay(ms) { const p = localParts(ms); return localMidnight(p.y, p.m, p.d); }
export function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
export function monthRange(y, m) { return { start: localMidnight(y, m, 1), end: localMidnight(y, m + 1, 1) }; }
export function monthRangeOf(ms) { const p = localParts(ms); return monthRange(p.y, p.m); }
export function addMonthsYM(y, m, n) { const t = y * 12 + (m - 1) + n; return { y: Math.floor(t / 12), m: (((t % 12) + 12) % 12) + 1 }; }
/** Día `day` del mes y/m ajustado al último día si el mes es más corto (corte 31 en febrero). */
export function dateInMonth(y, m, day) { return localMidnight(y, m, Math.min(day, daysInMonth(y, m))); }
export function addLocalDays(ms, n) { const p = localParts(ms); return localMidnight(p.y, p.m, p.d + n); }
export function daysBetween(a, b) { return Math.round((startOfLocalDay(b) - startOfLocalDay(a)) / DAY_MS); }
/** Semana lunes-domingo que contiene `ms`. */
export function weekRange(ms) {
  const p = localParts(ms);
  const back = (p.dow + 6) % 7;
  const start = localMidnight(p.y, p.m, p.d - back);
  return { start, end: addLocalDays(start, 7) };
}
export function dayRange(ms) { const start = startOfLocalDay(ms); return { start, end: addLocalDays(start, 1) }; }
export function inRange(ts, range) { return ts >= range.start && ts < range.end; }
/** Suma `n` meses a una fecha conservando el día cuando es posible. */
export function addMonths(ms, n) { const p = localParts(ms); const t = addMonthsYM(p.y, p.m, n); return dateInMonth(t.y, t.m, p.d); }
