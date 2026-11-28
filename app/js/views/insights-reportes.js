// Reportes: categorías, comercios, tendencia y flujo de efectivo, por mes o por año.
import { h } from '../ui/dom.js';
import { createCategoryBars } from '../ui/charts.js';
import { createMonthPicker } from '../ui/month-picker.js';
import { createEmptyState } from '../ui/states.js';
import { formatMXN } from '../core/money.js';
import { colorIndexOf } from '../app/lib.js';
import { asyncView, segmented } from './kit.js';
import { createFlowBars, createLineChart, createShareBar } from './insights-charts.js';
import { backLink, pageHead, section, stat, statRow, note, dataTable, createTabs, createYearPicker, fmtDate, fmtDelta, fmtPct } from './insights-ui.js';

const pctText = (c) => (c.deltaPct == null ? 'sin base' : `${c.deltaPct > 0 ? '+' : c.deltaPct < 0 ? '−' : ''}${Math.abs(c.deltaPct)} %`);

function comparisonBlock(cmp, title) {
  const t = cmp.totals;
  const rows = [['Gasto', t.spend], ['Ingresos', t.income], ['Ahorro', t.saved]].map(([k, x]) => [k, formatMXN(x.currentCents), formatMXN(x.previousCents), `${fmtDelta(x.deltaCents)} (${pctText(x)})`]);
  const cats = cmp.categories.filter((c) => c.currentCents || c.previousCents).slice(0, 6)
    .map((c) => [c.name, formatMXN(c.currentCents), formatMXN(c.previousCents), `${fmtDelta(c.deltaCents)} (${pctText(c)})`]);
  return section(title, cmp.label,
    dataTable({ caption: `Comparación contra ${cmp.label}`, headers: ['Concepto', 'Ahora', cmp.label, 'Cambio'], rows }),
    cats.length ? dataTable({ caption: `Categorías que más cambiaron contra ${cmp.label}`, headers: ['Categoría', 'Ahora', cmp.label, 'Cambio'], rows: cats }) : null);
}

function categoriesTab(r) {
  const out = [];
  const pos = r.categories.filter((c) => c.cents > 0);
  if (!pos.length) return [createEmptyState({ message: `No hay gastos en ${r.label}.`, iconName: 'inbox' })];
  out.push(h('p', { class: 'review-amount' }, formatMXN(r.totals.spendCents)), h('p', { class: 't-small' }, `Gastado en ${r.label}`));
  out.push(createCategoryBars({ items: pos.map((c) => ({ id: c.categoryId ?? 'none', label: c.name, valueCents: c.cents, colorIndex: colorIndexOf({ color_token: c.colorToken }) })), title: `Gasto por categoría, ${r.label}`, key: `rep-cat-${r.label}` }).el);
  out.push(dataTable({ caption: 'Gasto por categoría (tabla)', headers: ['Categoría', 'Monto', '% del gasto'], rows: [...r.categories.map((c) => [c.name, formatMXN(c.cents), fmtPct(c.share)]), ['Total', formatMXN(r.totals.spendCents), '100 %']] }));
  out.push(comparisonBlock(r.comparison.previous, 'Contra el periodo anterior'));
  if (r.comparison.sameLastYear) out.push(comparisonBlock(r.comparison.sameLastYear, 'Contra el mismo mes del año pasado'));
  out.push(section('Gastos inusuales', String(r.anomalies.length), r.anomalies.length
    ? h('ul', { class: 'mv-list' }, r.anomalies.map((a) => h('li', { class: 'mv' }, h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, a.merchant || a.categoryName), h('span', { class: 'mv-meta' }, `${a.categoryName}${a.occurredAt ? ` · ${fmtDate(a.occurredAt)}` : ''} · ${a.reason}`)), h('span', { class: 'mv-amt' }, formatMXN(a.amountCents)))))
    : h('p', { class: 't-small' }, 'No hay gastos fuera de lo habitual en este periodo.')));
  return out;
}

function merchantsTab(r) {
  const m = r.merchants;
  if (!m.rows.length) return [createEmptyState({ message: `No hay gastos con comercio en ${r.label}.`, iconName: 'inbox' })];
  return [
    createCategoryBars({ items: m.rows.map((x) => ({ id: x.merchant, label: x.merchant, valueCents: x.cents, colorIndex: 1 })), title: `Comercios con más gasto, ${r.label}`, key: `rep-mer-${r.label}` }).el,
    dataTable({ caption: 'Comercios con más gasto (tabla)', headers: ['Comercio', 'Monto', 'Compras'], rows: [...m.rows.map((x) => [x.merchant, formatMXN(x.cents), String(x.count)]), ['Otros y sin comercio', formatMXN(m.otherCents), '—'], ['Total', formatMXN(r.totals.spendCents), '']] }),
  ];
}

function trendTab(r) {
  const ms = r.trend.months;
  if (!ms.some((m) => m.incomeCents || m.spendCents)) return [createEmptyState({ message: 'Aún no hay meses con movimientos para comparar.', iconName: 'inbox' })];
  return [
    createFlowBars({ months: ms, title: 'Ingresos y gastos de los últimos 12 meses' }).el,
    createLineChart({ series: [{ id: 's', label: 'Gasto mensual', values: ms.map((m) => m.spendCents) }], xFirst: ms[0].label, xLast: ms[ms.length - 1].label, title: 'Evolución del gasto mensual', summary: `De ${formatMXN(ms[0].spendCents)} a ${formatMXN(ms[ms.length - 1].spendCents)}.`,
      tableHeaders: ['Mes', 'Gasto'], tableRows: ms.map((m) => [m.label, formatMXN(m.spendCents)]) }).el,
  ];
}

function flowTab(r) {
  const f = r.flow, d = r.distribution;
  const out = [statRow(stat({ label: 'Ingresos', value: formatMXN(d.incomeCents), tone: 'ingreso' }), stat({ label: 'Gastos', value: formatMXN(d.spendCents) }), stat({ label: f.periodNetCents >= 0 ? 'Te quedó' : 'Faltó', value: formatMXN(Math.abs(f.periodNetCents)), tone: f.periodNetCents >= 0 ? undefined : 'alerta' }))];
  if (d.incomeCents <= 0) out.push(note('Sin ingresos registrados en este periodo, no puedo repartirlos. Registra tu sueldo para ver a dónde se va.'));
  else {
    const rem = d.remainderCents;
    out.push(h('p', null, `Capacidad de ahorro del periodo: ${fmtPct(f.savingsRate)} de tus ingresos.`));
    out.push(createShareBar({ totalCents: d.incomeCents, items: [{ label: 'Gastos', cents: d.spendCents, tone: 'gasto' }, { label: 'Ahorro apartado', cents: d.savedCents, tone: 'ahorro' }, { label: rem >= 0 ? 'Libre' : 'Déficit', cents: Math.abs(rem), tone: rem >= 0 ? 'libre' : 'deficit' }], title: 'A dónde se fue tu ingreso' }).el);
    if (rem < 0) out.push(note(`Gastaste y apartaste ${formatMXN(-rem)} más de lo que ingresó en este periodo.`, { tone: 'atencion' }));
  }
  out.push(h('p', null, `Con tus últimos 3 meses, podrías apartar unos ${formatMXN(f.savingCapacityCents)} al mes (estimación).`));
  const ms = f.months;
  out.push(createLineChart({ series: [{ id: 'n', label: 'Ingresos menos gastos', values: ms.map((m) => m.netCents) }], xFirst: ms[0].label, xLast: ms[ms.length - 1].label, title: 'Flujo de efectivo mensual', summary: 'Ingresos menos gastos de cada mes.',
    tableHeaders: ['Mes', 'Ingresos', 'Gastos', 'Resultado'], tableRows: ms.map((m) => [m.label, formatMXN(m.incomeCents), formatMXN(m.spendCents), formatMXN(m.netCents)]) }).el);
  return out;
}

export function reportesView(app) {
  return {
    title: 'Reportes', tab: 'inicio',
    render() {
      const sel = { mode: 'month', year: null, month: null };
      let tab = 'categorias';
      const v = asyncView({
        load: async () => {
          const r = await app.insights.loadReport({ year: sel.year ?? undefined, month: sel.mode === 'year' ? null : sel.month ?? undefined, now: app.now() });
          sel.year = r.selection.year; sel.month = r.selection.month ?? sel.month ?? 1;
          return r;
        },
        build: (r, reload) => {
          const mode = segmented({ label: 'Periodo', items: [{ id: 'month', label: 'Mes' }, { id: 'year', label: 'Año' }], value: sel.mode, onChange: (m) => { sel.mode = m; reload(); } });
          const b = r.bounds;
          const picker = sel.mode === 'year'
            ? createYearPicker({ year: sel.year, min: b.minYear, max: b.maxYear, onChange: (y) => { sel.year = y; reload(); } })
            : createMonthPicker({ year: sel.year, month: sel.month, min: { year: b.minYear, month: b.minMonth }, max: { year: b.maxYear, month: b.maxMonth }, onChange: ({ year, month }) => { sel.year = year; sel.month = month; reload(); } });
          const root = h('div', null, backLink('#/inicio', 'Inicio'), pageHead('Reportes', r.label), h('div', { class: 'ins-controls' }, mode.el, picker.el));
          if (r.totals.spendCents === 0 && r.totals.incomeCents === 0) { root.append(createEmptyState({ message: `No hay movimientos en ${r.label}. Elige otro periodo.`, iconName: 'inbox' })); return root; }
          const tabs = createTabs({ label: 'Secciones del reporte', value: tab, tabs: [{ id: 'categorias', label: 'Categorías' }, { id: 'comercios', label: 'Comercios' }, { id: 'tendencia', label: 'Tendencia' }, { id: 'flujo', label: 'Flujo' }], onChange: (id) => { tab = id; paint(); } });
          const paint = () => { tabs.panel.replaceChildren(...({ categorias: categoriesTab, comercios: merchantsTab, tendencia: trendTab, flujo: flowTab }[tab])(r)); };
          paint();
          root.append(tabs.el);
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}
