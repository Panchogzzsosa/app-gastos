import { h, s, catClass } from './dom.js';
import { formatMXN } from '../core/money.js';
import { barGeometry, linePoints, pathD, areaD, niceMax, ratio, yFor, staggerDelay } from './chart-math.js';
import { shouldAnimateOnce, nextFrames } from './motion.js';

function a11yTable(caption, headers, rows) {
  return h('table', { class: 'sr-only' },
    h('caption', null, caption),
    h('thead', null, h('tr', null, headers.map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', null, c)))))));
}
function reveal(el, key, signature) {
  const animate = key ? shouldAnimateOnce(key, signature) : false;
  if (!animate) { el.classList.add('is-static', 'is-drawn'); return; }
  nextFrames(() => el.classList.add('is-drawn'));
}

/**
 * Barras horizontales por categoría, ordenadas de mayor a menor.
 * createCategoryBars({items:[{id,label,valueCents,colorIndex}], title, key?, onSelect?(item)})
 */
export function createCategoryBars({ items, title = 'Gasto por categoría', key, onSelect } = {}) {
  const sorted = [...items].sort((a, b) => b.valueCents - a.valueCents);
  const max = Math.max(1, ...sorted.map((i) => i.valueCents));
  const total = sorted.reduce((a, i) => a + i.valueCents, 0);
  const detail = h('p', { class: 'chart-detail', 'aria-live': 'polite' });
  const list = h('div', { class: 'cat-bars' });
  sorted.forEach((it, i) => {
    const pct = total > 0 ? Math.round((it.valueCents / total) * 100) : 0;
    const svg = s('svg', { viewBox: '0 0 100 8', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' },
      s('rect', { class: 'bar-track', x: 0, y: 0, width: 100, height: 8, rx: 4 }),
      s('rect', { class: `bar-fill ${catClass(it.colorIndex)}`, x: 0, y: 0, width: Math.max(1.5, ratio(it.valueCents, max) * 100), height: 8, rx: 4 }));
    // retraso escalonado por CSSOM (no atributo style: CSP)
    svg.lastChild.style.setProperty('--delay', `${staggerDelay(i, sorted.length)}ms`);
    const body = [
      h('span', { class: 'cat-bar-top' },
        h('span', { class: 'cat-bar-name' }, h('span', { class: `mv-dot ${catClass(it.colorIndex)}`, 'aria-hidden': 'true' }), it.label),
        h('span', { class: 'cat-bar-amt' }, `${formatMXN(it.valueCents)} · ${pct}%`)),
      svg,
    ];
    const row = onSelect
      ? h('button', { class: 'cat-bar pressable', type: 'button', onclick: () => { detail.textContent = `${it.label}: ${formatMXN(it.valueCents)} (${pct}% del total)`; onSelect(it); } }, body)
      : h('div', { class: 'cat-bar' }, body);
    list.appendChild(row);
  });
  const el = h('figure', { class: 'chart', role: 'group', 'aria-label': title },
    list, detail,
    a11yTable(title, ['Categoría', 'Monto', 'Porcentaje'], sorted.map((it) => [it.label, formatMXN(it.valueCents), `${total > 0 ? Math.round((it.valueCents / total) * 100) : 0}%`])));
  reveal(el, key, JSON.stringify(sorted.map((i) => i.valueCents)));
  return { el, items: sorted };
}

/**
 * Barras de gasto diario con línea punteada del ritmo permitido.
 * createDailyBars({days:[{label,cents}], todayIndex, paceCents, title, key?})
 */
export function createDailyBars({ days, todayIndex = -1, paceCents = 0, title = 'Gasto diario', key } = {}) {
  const W = 300, H = 80;
  const max = niceMax(Math.max(paceCents, ...days.map((d) => d.cents), 0));
  const geo = barGeometry(days.map((d) => d.cents), { width: W, height: H, gap: 3, max });
  const svg = s('svg', { viewBox: `0 0 ${W} ${H + 14}`, role: 'img', 'aria-label': `${title}. ${days.length} días. Hoy: ${todayIndex >= 0 ? formatMXN(days[todayIndex].cents) : 'sin dato'}.`, focusable: 'false' });
  geo.forEach((g, i) => {
    const r = s('rect', { class: `day-bar${i === todayIndex ? ' day-bar--today' : ''}`, x: g.x, y: g.y, width: g.w, height: g.h, rx: 2 });
    r.style.setProperty('--delay', `${staggerDelay(i, geo.length)}ms`);
    svg.appendChild(r);
  });
  if (paceCents > 0) {
    const y = yFor(paceCents, { height: H, max });
    svg.appendChild(s('line', { class: 'pace-line', x1: 0, x2: W, y1: y, y2: y }));
  }
  if (days.length) {
    svg.appendChild(s('text', { class: 'chart-axis', x: 0, y: H + 12 }, days[0].label));
    svg.appendChild(s('text', { class: 'chart-axis', x: W, y: H + 12, 'text-anchor': 'end' }, days[days.length - 1].label));
  }
  const el = h('figure', { class: 'chart' }, svg,
    h('p', { class: 'chart-detail' }, paceCents > 0 ? `Línea punteada: ritmo permitido ${formatMXN(paceCents)} al día.` : ''),
    a11yTable(title, ['Día', 'Gasto'], days.map((d) => [d.label, formatMXN(d.cents)])));
  reveal(el, key, JSON.stringify(days.map((d) => d.cents)));
  return { el };
}

/**
 * Línea de tendencia (trazo con stroke-dashoffset, relleno plano al 8%).
 * createTrendLine({points:[{label,cents}], title, key?})
 */
export function createTrendLine({ points, title = 'Tendencia', key } = {}) {
  const W = 300, H = 90;
  const pts = linePoints(points.map((p) => p.cents), { width: W, height: H, pad: 6 });
  const svg = s('svg', { viewBox: `0 0 ${W} ${H + 14}`, role: 'img', 'aria-label': `${title}. ${points.length} puntos, de ${points.length ? formatMXN(points[0].cents) : '—'} a ${points.length ? formatMXN(points[points.length - 1].cents) : '—'}.`, focusable: 'false' });
  if (pts.length) {
    svg.appendChild(s('path', { class: 'trend-area', d: areaD(pts, H) }));
    svg.appendChild(s('path', { class: 'trend-line', d: pathD(pts), pathLength: 1 }));
    const last = pts[pts.length - 1];
    svg.appendChild(s('circle', { class: 'trend-dot', cx: last.x, cy: last.y, r: 3.5 }));
    svg.appendChild(s('text', { class: 'chart-axis', x: 0, y: H + 12 }, points[0].label));
    svg.appendChild(s('text', { class: 'chart-axis', x: W, y: H + 12, 'text-anchor': 'end' }, points[points.length - 1].label));
  }
  const el = h('figure', { class: 'chart' }, svg,
    a11yTable(title, ['Periodo', 'Monto'], points.map((p) => [p.label, formatMXN(p.cents)])));
  reveal(el, key, JSON.stringify(points.map((p) => p.cents)));
  return { el };
}
