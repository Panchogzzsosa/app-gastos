// Lógica pura de formato (sin DOM). El dinero siempre en centavos enteros.
import { formatMXN, parseAmountToCents } from '../core/money.js';

/** Divide "$8,420.50" en {sign, int:'$8,420', dec:'.50'}; el signo negativo usa U+2212. */
export function splitMXN(cents) {
  const full = formatMXN(cents);
  const neg = full.startsWith('-');
  const body = neg ? full.slice(1) : full;
  const i = body.lastIndexOf('.');
  return { sign: neg ? '−' : '', int: i < 0 ? body : body.slice(0, i), dec: i < 0 ? '' : body.slice(i) };
}
/** Texto accesible/visible de un monto con signo tipográfico: gasto "−$86.00", ingreso "+$100.00". */
export function signedMXN(cents, type) {
  const abs = Math.abs(cents);
  const base = formatMXN(abs);
  if (type === 'ingreso') return '+' + base;
  if (type === 'gasto') return '−' + base;
  return cents < 0 ? '−' + base : base;
}
/** Sin centavos para resúmenes ("$22,000"). */
export function compactMXN(cents) {
  const neg = cents < 0;
  const whole = Math.round(Math.abs(cents) / 100);
  const s = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(whole);
  return (neg ? '−' : '') + s;
}
/** Limpia lo tecleado en el campo de monto: dígitos y un punto, máx. 2 decimales, sin ceros a la izquierda. */
export function sanitizeAmountText(raw) {
  let t = String(raw ?? '').replace(/,/g, '').replace(/[^\d.]/g, '');
  const firstDot = t.indexOf('.');
  if (firstDot >= 0) t = t.slice(0, firstDot + 1) + t.slice(firstDot + 1).replace(/\./g, '');
  let [whole, frac] = t.split('.');
  whole = whole.replace(/^0+(?=\d)/, '');
  if (whole.length > 10) whole = whole.slice(0, 10);
  if (frac !== undefined) return `${whole === '' ? '0' : whole}.${frac.slice(0, 2)}`;
  return whole;
}
/** "1234567.5" -> "1,234,567.5" (conserva el punto final mientras se teclea). */
export function groupAmountText(clean) {
  const [whole, frac] = clean.split('.');
  const g = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === undefined ? g : `${g}.${frac}`;
}
/** Texto limpio -> centavos enteros, o null si vacío / inválido. */
export function amountTextToCents(clean) {
  if (!clean || clean === '.' ) return null;
  const t = clean.endsWith('.') ? clean.slice(0, -1) : clean;
  if (t === '') return null;
  try { return parseAmountToCents(t); } catch { return null; }
}
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
export function monthName(month) { return MESES[month - 1]; }
export function monthLabel(year, month) {
  const n = MESES[month - 1];
  return `${n[0].toUpperCase()}${n.slice(1)} ${year}`;
}
export function shiftMonth(year, month, delta) {
  const idx = year * 12 + (month - 1) + delta;
  return { year: Math.floor(idx / 12), month: (idx % 12 + 12) % 12 + 1 };
}
export function compareMonth(a, b) { return (a.year * 12 + a.month) - (b.year * 12 + b.month); }
/** Interpolación lineal en centavos enteros para el conteo de la cifra. */
export function interpolateCents(from, to, t) {
  return Math.round(from + (to - from) * Math.min(1, Math.max(0, t)));
}
