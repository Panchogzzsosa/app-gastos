// Cálculo puro para los gráficos SVG (sin DOM). Coordenadas redondeadas a 2 decimales.
const r2 = (n) => Math.round(n * 100) / 100;

/** Máximo "redondo" para el eje: 1, 2, 2.5, 5 o 10 por potencia de diez. */
export function niceMax(value) {
  if (!(value > 0)) return 1;
  const exp = Math.floor(Math.log10(value));
  const base = Math.pow(10, exp);
  const f = value / base;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return step * base;
}
/** Fracción 0..1 de `value` respecto a `max` (acotada). */
export function ratio(value, max) {
  if (!(max > 0) || !(value > 0)) return 0;
  return Math.min(1, value / max);
}
/**
 * Geometría de barras verticales. values en cualquier unidad (centavos).
 * Devuelve [{x, y, w, h, value}] dentro de un viewBox width x height.
 */
export function barGeometry(values, { width, height, gap = 3, max } = {}) {
  const n = values.length;
  if (!n) return [];
  const top = max ?? niceMax(Math.max(...values, 0));
  const w = Math.max(2, (width - gap * (n - 1)) / n);
  return values.map((v, i) => {
    const h = Math.max(v > 0 ? 2 : 0, ratio(v, top) * height);
    return { x: r2(i * (w + gap)), y: r2(height - h), w: r2(w), h: r2(h), value: v };
  });
}
/** Posición y del valor en un eje 0..max con alto `height` (para línea de ritmo). */
export function yFor(value, { height, max }) { return r2(height - ratio(value, max) * height); }

/** Puntos (x,y) de una línea de tendencia. Con 1 punto, queda centrado. */
export function linePoints(values, { width, height, pad = 4, max, min = 0 } = {}) {
  const n = values.length;
  if (!n) return [];
  const hi = max ?? Math.max(...values);
  const span = hi - min > 0 ? hi - min : 1;
  const innerH = height - pad * 2;
  return values.map((v, i) => ({
    x: r2(n === 1 ? width / 2 : pad + (i * (width - pad * 2)) / (n - 1)),
    y: r2(pad + innerH - ((v - min) / span) * innerH),
    value: v,
  }));
}
/** Atributo d de un path "M x y L x y ..." (líneas rectas: honesto y barato). */
export function pathD(points) {
  if (!points.length) return '';
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ');
}
/** Relleno plano bajo la línea (cierra hasta la base). */
export function areaD(points, baseY) {
  if (!points.length) return '';
  const first = points[0], last = points[points.length - 1];
  return `${pathD(points)} L${last.x} ${baseY} L${first.x} ${baseY} Z`;
}
/** Retraso escalonado: 30 ms por elemento con tope de 400 ms en total. */
export function staggerDelay(index, count, stepMs = 30, capMs = 400) {
  if (count <= 1) return 0;
  return Math.min(index * stepMs, capMs);
}
