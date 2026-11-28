// Normalización de texto, fechas locales (America/Mexico_City), cuentas y comercios.
// Todo es puro: nada lee el reloj del sistema ni la zona horaria del sistema.
import { TIMEZONE } from './config.js';

const MAX_INPUT = 8192; // tope duro de caracteres que se analizan (defensa contra entradas gigantes)

export function stripAccents(s) {
  return String(s).normalize('NFD').replace(/\p{M}+/gu, '');
}

// NFKC (convierte espacios no separables, anchos completos, etc.), quita caracteres de ancho cero,
// colapsa cualquier espacio/control en un espacio simple.
export function normalizeText(s) {
  if (s == null) return '';
  return String(s)
    .slice(0, MAX_INPUT)
    .normalize('NFKC')
    .replace(/[​-‍⁠﻿]/g, '')
    .replace(/[\s\u0000-\u001F\u007F-\u009F]+/g, ' ')
    .trim();
}

// Quita "Esta información te ayuda ... Abre para más detalles." SOLO para extraer; el crudo no se toca.
export function stripTrailer(text) {
  const s = String(text);
  const start = stripAccents(s).toLowerCase().indexOf('esta informacion te ayuda');
  if (start < 0) return s;
  const rest = s.slice(start);
  const m = /abre para m[aá]s detalles\.?/i.exec(rest) || /\d{1,2} de [a-záéíóú.]{3,12} de \d{4}/i.exec(rest);
  // Sin cierre conocido ni fecha posterior: se descarta desde el sufijo hasta el final.
  if (!m) return s.slice(0, start).trim();
  const end = start + m.index + (/^abre/i.test(m[0]) ? m[0].length : 0);
  return `${s.slice(0, start)} ${s.slice(end)}`.replace(/\s+/g, ' ').trim();
}

// ---- Meses en español (sin acentos, minúsculas) ----
const MONTHS = Object.freeze({
  enero: 1, ene: 1, febrero: 2, feb: 2, marzo: 3, mar: 3, abril: 4, abr: 4, mayo: 5, may: 5,
  junio: 6, jun: 6, julio: 7, jul: 7, agosto: 8, ago: 8,
  septiembre: 9, setiembre: 9, sept: 9, sep: 9, set: 9,
  octubre: 10, oct: 10, noviembre: 11, nov: 11, diciembre: 12, dic: 12,
});
export function parseMonth(name) {
  if (typeof name !== 'string') return null;
  const k = stripAccents(name).toLowerCase().replace(/\.$/, '');
  return Object.hasOwn(MONTHS, k) ? MONTHS[k] : null;
}

// ---- Zona horaria sin depender del TZ del sistema ----
const dtfCache = new Map();
function dtf(tz) {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

export function localParts(ts, tz = TIMEZONE) {
  const parts = dtf(tz).formatToParts(new Date(ts));
  const g = (t) => Number(parts.find((p) => p.type === t).value);
  return { year: g('year'), month: g('month'), day: g('day'), hour: g('hour') % 24, minute: g('minute'), second: g('second') };
}

// Desfase (ms) de la zona respecto a UTC en el instante ts (negativo al oeste de Greenwich).
export function tzOffsetMs(ts, tz = TIMEZONE) {
  const p = localParts(ts, tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000;
}

// Fecha/hora local de pared -> epoch ms UTC. null si la fecha no existe (31 de febrero, 25:00...).
export function localToEpoch(year, month, day, hour = 0, minute = 0, tz = TIMEZONE) {
  if (![year, month, day, hour, minute].every(Number.isInteger)) return null;
  if (month < 1 || month > 12 || day < 1 || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const chk = new Date(guess);
  if (chk.getUTCMonth() !== month - 1 || chk.getUTCDate() !== day) return null;
  // Dos pasadas: el desfase puede cambiar entre la estimación y el resultado (horario de verano).
  let t = guess - tzOffsetMs(guess, tz);
  t = guess - tzOffsetMs(t, tz);
  return t;
}

const DAY_MS = 86_400_000;
export const FUTURE_TOLERANCE_MS = 7 * DAY_MS;

// Día/mes/hora sin año -> epoch. Criterio: entre los años (y-1, y, y+1) válidos se elige el más reciente
// que NO caiga más de 7 días después de post_time. Cubre dic->ene (aviso del 31-dic procesado en enero)
// y el reloj ligeramente adelantado (aviso de 1-ene con post_time 31-dic). Febrero 29 solo en bisiestos.
export function inferYearDate({ day, month, hour, minute }, postTime, tz = TIMEZONE) {
  const y = localParts(postTime, tz).year;
  let best = null;
  for (const year of [y - 1, y, y + 1]) {
    const t = localToEpoch(year, month, day, hour, minute, tz);
    if (t === null || t > postTime + FUTURE_TOLERANCE_MS) continue;
    if (best === null || t > best) best = t;
  }
  if (best === null) return null;
  const delta = Math.abs(postTime - best);
  // Si la hora impresa difiere mucho de post_time (>2 días) la fecha es menos fiable.
  const dateConfidence = delta <= 2 * DAY_MS ? 'high' : delta <= 30 * DAY_MS ? 'medium' : 'low';
  return { occurredAt: best, dateConfidence };
}

// ---- Cuenta ----
// `*51428` -> last4 '1428', hint '51428' (conserva el crudo; el 5º dígito puede ser prefijo del banco).
export function extractAccount(text) {
  const m = /\*\s?(\d{4,6})(?!\d)/.exec(String(text));
  if (!m) return { accountLast4: null, accountHintRaw: null };
  return { accountLast4: m[1].slice(-4), accountHintRaw: m[1] };
}

// ---- Comercio ----
// Prefijos de procesador de pago (se quitan en bucle, por si vienen encadenados).
export const PROCESSOR_PREFIXES = Object.freeze([
  /^EBANX\s{0,3}\d{0,3}\s{0,3}\*\s{0,3}/,
  /^MP\s{0,3}\*\s{0,3}/,
  /^PAYPAL\s{0,3}\*\s{0,3}/,
  /^CLIP\s{0,3}MX\s{0,3}\*\s{0,3}/,
  /^STP\s{0,3}[*\-]\s{0,3}/,
  /^STP\s+(?=\S)/,
]);

export function normalizeMerchant(raw) {
  if (raw == null) return null;
  let s = stripAccents(normalizeText(raw)).toUpperCase().slice(0, 200);
  for (let i = 0; i < 4; i++) {
    let changed = false;
    for (const re of PROCESSOR_PREFIXES) {
      const next = s.replace(re, '');
      if (next !== s && next.length > 0) { s = next; changed = true; }
    }
    if (!changed) break;
  }
  // Sufijo numérico pegado a letras ("SHEIN1" -> "SHEIN") o "#123" de sucursal.
  s = s.replace(/#\s?\d{1,6}$/, '').replace(/([A-Z])\d{1,6}$/, '$1');
  s = s.replace(/\s+/g, ' ').trim();
  return s || null;
}
