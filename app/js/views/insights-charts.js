// Gráficos SVG propios para reportes, patrimonio, proyección y metas. Sin librerías.
// Reglas: cada gráfico trae `role="img"` + resumen, una tabla equivalente (solo lectores) y el detalle en una
// línea fija bajo el gráfico (sin tooltips). El color nunca es el único indicador: hay leyenda, trazo y tabla.
import { h, s } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { formatMXN } from '../core/money.js';
import { compactMXN } from '../ui/format.js';
import { linePoints, pathD, areaD, niceMax, ratio } from '../ui/chart-math.js';
import { announce } from '../ui/a11y.js';

const W = 300;

function a11yTable(caption, headers, rows) {
  return h('table', { class: 'sr-only' },
    h('caption', null, caption),
    h('thead', null, h('tr', null, headers.map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', null, c)))))));
}
const legendItem = (cls, text) => h('li', { class: 'ins-legend-item' }, h('span', { class: `ins-swatch ${cls}`, 'aria-hidden': 'true' }), text);

/**
 * Línea(s) de saldo/ahorro. series: [{id,label,values:[cents],dash?}]. baseline: 'zero' (honesto con cero visible)
 * o 'min' (para magnitudes grandes con poca variación; el rango se rotula debajo).
 * createLineChart({series, xFirst, xLast, title, summary, refLines?:[{cents,label}], baseline='zero', tableHeaders, tableRows, detail?})
 */
export function createLineChart({ series, xFirst, xLast, title, summary, refLines = [], baseline = 'zero', tableHeaders, tableRows, detail } = {}) {
  const H = 110, pad = 8;
  const all = series.flatMap((x) => x.values);
  const refs = refLines.map((r) => r.cents);
  let lo = Math.min(...all, ...refs), hi = Math.max(...all, ...refs);
  if (baseline === 'zero') { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  if (hi === lo) hi = lo + 1;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H + 16}`, role: 'img', 'aria-label': `${title}. ${summary}`, focusable: 'false' });
  const yOf = (v) => linePoints([v], { width: W, height: H, pad, max: hi, min: lo })[0].y;
  if (lo < 0 && hi > 0) svg.appendChild(s('line', { class: 'ins-zero', x1: 0, x2: W, y1: yOf(0), y2: yOf(0) }));
  for (const r of refLines) {
    const y = yOf(r.cents);
    svg.appendChild(s('line', { class: 'pace-line', x1: 0, x2: W, y1: y, y2: y }));
    svg.appendChild(s('text', { class: 'chart-axis', x: W, y: y - 3, 'text-anchor': 'end' }, r.label));
  }
  series.forEach((ser, i) => {
    const pts = linePoints(ser.values, { width: W, height: H, pad, max: hi, min: lo });
    if (series.length === 1) svg.appendChild(s('path', { class: 'trend-area', d: areaD(pts, H) }));
    svg.appendChild(s('path', { class: `ins-line ins-line--${i}${ser.dash ? ' ins-line--dash' : ''}`, d: pathD(pts) }));
    const last = pts[pts.length - 1];
    if (last) svg.appendChild(s('circle', { class: `ins-dot ins-dot--${i}`, cx: last.x, cy: last.y, r: 3.5 }));
    if (i === 0) {
      const min = ser.values.indexOf(Math.min(...ser.values));
      if (series.length === 1 && ser.values.length > 2 && min > 0 && min < ser.values.length - 1) {
        svg.appendChild(s('circle', { class: 'ins-min', cx: pts[min].x, cy: pts[min].y, r: 4 }));
      }
    }
  });
  svg.appendChild(s('text', { class: 'chart-axis', x: 0, y: H + 13 }, xFirst));
  svg.appendChild(s('text', { class: 'chart-axis', x: W, y: H + 13, 'text-anchor': 'end' }, xLast));
  const legend = series.length > 1 || series.some((x) => x.dash)
    ? h('ul', { class: 'ins-legend' }, series.map((x, i) => legendItem(`ins-swatch--${i}${x.dash ? ' ins-swatch--dash' : ''}`, x.label))) : null;
  const range = h('p', { class: 'chart-detail' }, detail ?? `Rango: de ${compactMXN(lo)} a ${compactMXN(hi)}${baseline === 'min' ? ' (el eje no empieza en cero)' : ''}.`);
  return { el: h('figure', { class: 'chart ins-chart' }, svg, legend, range, a11yTable(title, tableHeaders, tableRows)) };
}

/**
 * Barras agrupadas de ingresos y gastos por mes, con selección por flechas (48 dp) y detalle en una línea.
 * createFlowBars({months:[{label,incomeCents,spendCents}], title, selected?})
 */
export function createFlowBars({ months, title = 'Ingresos y gastos por mes', selected = months.length - 1 } = {}) {
  const H = 100;
  const n = months.length;
  const max = niceMax(Math.max(1, ...months.flatMap((m) => [m.incomeCents, m.spendCents])));
  const gw = W / Math.max(1, n), bw = gw * 0.36;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H + 16}`, role: 'img', focusable: 'false',
    'aria-label': `${title}. ${n} meses. Barra rellena: ingresos; barra con borde: gastos.` });
  const groups = months.map((m, i) => {
    const g = s('g', { class: 'ins-group' });
    g.appendChild(s('rect', { class: 'ins-sel', x: i * gw, y: 0, width: gw, height: H, rx: 3 }));
    const hi = Math.max(m.incomeCents > 0 ? 2 : 0, ratio(m.incomeCents, max) * H);
    const hs = Math.max(m.spendCents > 0 ? 2 : 0, ratio(m.spendCents, max) * H);
    g.appendChild(s('rect', { class: 'ins-bar ins-bar--in', x: i * gw + gw * 0.1, y: H - hi, width: bw, height: hi, rx: 2 }));
    g.appendChild(s('rect', { class: 'ins-bar ins-bar--out', x: i * gw + gw * 0.54, y: H - hs, width: bw, height: hs, rx: 2 }));
    svg.appendChild(g);
    return g;
  });
  svg.appendChild(s('line', { class: 'ins-zero', x1: 0, x2: W, y1: H, y2: H }));
  if (n) {
    svg.appendChild(s('text', { class: 'chart-axis', x: 0, y: H + 13 }, months[0].label));
    svg.appendChild(s('text', { class: 'chart-axis', x: W, y: H + 13, 'text-anchor': 'end' }, months[n - 1].label));
  }
  const detail = h('p', { class: 'chart-detail', 'aria-live': 'polite' });
  let cur = Math.min(Math.max(selected, 0), Math.max(0, n - 1));
  const prev = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mes anterior del gráfico', onclick: () => move(-1) }, icon('chevronLeft'));
  const next = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mes siguiente del gráfico', onclick: () => move(1) }, icon('chevronRight'));
  function paint(say) {
    groups.forEach((g, i) => g.classList.toggle('is-selected', i === cur));
    const m = months[cur];
    if (!m) { detail.textContent = ''; return; }
    const net = m.incomeCents - m.spendCents;
    detail.textContent = `${m.label}: ingresos ${formatMXN(m.incomeCents)}, gastos ${formatMXN(m.spendCents)}, ${net >= 0 ? 'quedaron' : 'faltaron'} ${formatMXN(Math.abs(net))}.`;
    prev.disabled = cur <= 0; next.disabled = cur >= n - 1;
    if (say) announce(detail.textContent);
  }
  function move(d) { cur = Math.min(Math.max(cur + d, 0), n - 1); paint(true); }
  paint(false);
  const legend = h('ul', { class: 'ins-legend' }, legendItem('ins-swatch--in', 'Ingresos (relleno)'), legendItem('ins-swatch--out', 'Gastos (borde)'));
  const el = h('figure', { class: 'chart ins-chart' }, svg, legend,
    h('div', { class: 'ins-stepper' }, prev, detail, next),
    a11yTable(title, ['Mes', 'Ingresos', 'Gastos', 'Resultado'], months.map((m) => [m.label, formatMXN(m.incomeCents), formatMXN(m.spendCents), formatMXN(m.incomeCents - m.spendCents)])));
  return { el, select: (i) => { cur = Math.min(Math.max(i, 0), n - 1); paint(false); } };
}

/**
 * Barra apilada de a dónde va el dinero. items: [{label, cents, tone:'gasto'|'ahorro'|'libre'|'deficit'}].
 * Cada tramo lleva su etiqueta, monto y porcentaje en la lista (no depende del color).
 */
export function createShareBar({ items, totalCents, title = 'Distribución del dinero' } = {}) {
  const pos = items.filter((i) => i.cents > 0);
  const sum = pos.reduce((a, i) => a + i.cents, 0) || 1;
  let x = 0;
  const svg = s('svg', { viewBox: '0 0 100 10', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' },
    s('rect', { class: 'bar-track', x: 0, y: 0, width: 100, height: 10, rx: 5 }));
  for (const it of pos) {
    const w = (it.cents / sum) * 100;
    svg.appendChild(s('rect', { class: `ins-seg ins-seg--${it.tone}`, x: Math.round(x * 100) / 100, y: 0, width: Math.max(0.8, Math.round(w * 100) / 100), height: 10 }));
    x += w;
  }
  const list = h('ul', { class: 'ins-share-list' }, items.map((it) => h('li', null,
    h('span', { class: `ins-swatch ins-swatch--${it.tone}`, 'aria-hidden': 'true' }),
    h('span', { class: 'ins-share-name' }, it.label),
    h('span', { class: 'num' }, `${formatMXN(it.cents)}${totalCents > 0 ? ` · ${Math.round((it.cents / totalCents) * 100)} %` : ''}`))));
  return { el: h('figure', { class: 'chart ins-chart', role: 'group', 'aria-label': title }, svg, list) };
}
