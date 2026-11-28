// Dinero siempre en centavos enteros (Number entero seguro). Nunca float.
export function parseAmountToCents(text) {
  if (typeof text !== 'string') throw new TypeError('amount must be string');
  const m = /^\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s*$/.exec(text);
  if (!m) throw new RangeError(`monto inválido: ${text}`);
  const whole = Number(m[1].replace(/,/g, ''));
  const frac = Number((m[2] || '').padEnd(2, '0') || '0');
  const cents = whole * 100 + frac;
  if (!Number.isSafeInteger(cents)) throw new RangeError('monto fuera de rango');
  return cents;
}
export function formatMXN(cents, { sign = false } = {}) {
  if (!Number.isSafeInteger(cents)) throw new TypeError('cents must be integer');
  const neg = cents < 0, abs = Math.abs(cents);
  const s = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(abs / 100);
  return (neg ? '-' : sign && cents > 0 ? '+' : '') + s;
}
// Reparte `total` en partes según `weights` con el método del mayor resto: la suma es exactamente `total`.
export function allocate(total, weights) {
  if (!Number.isSafeInteger(total) || total < 0) throw new RangeError('total inválido');
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(sum > 0) || weights.some((w) => w < 0)) throw new RangeError('pesos inválidos');
  const raw = weights.map((w) => (total * w) / sum);
  const base = raw.map(Math.floor);
  let rest = total - base.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - base[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; rest > 0; k++, rest--) base[order[k][1]]++;
  return base;
}
