// Presupuestos: avance del tope del mes y gasto por categoría (los topes por categoría llegan en una fase posterior).
import { h } from '../ui/dom.js';
import { createProgressBar } from '../ui/progress.js';
import { createCategoryBars } from '../ui/charts.js';
import { createEmptyState } from '../ui/states.js';
import { monthLabel } from '../ui/format.js';
import { formatMXN } from '../core/money.js';
import { asyncView } from './kit.js';

export function presupuestosView(app) {
  return {
    title: 'Presupuestos', tab: 'presupuestos',
    render() {
      const v = asyncView({
        load: () => app.services.loadBudgetView({ now: app.now() }),
        build: (d) => {
          const ratio = d.capCents > 0 ? d.spentCents / d.capCents : 0;
          const bar = createProgressBar({ value: ratio, label: 'Gasto del mes frente al tope', valueText: `Gastado ${Math.round(ratio * 100)} % del tope` });
          const root = h('div', null, h('h1', { class: 't-title' }, 'Presupuestos'), h('p', { class: 't-small' }, monthLabel(d.year, d.month)),
            h('p', null, `Gastado ${formatMXN(d.spentCents)} de ${formatMXN(d.capCents)}`), bar.el,
            h('p', { class: 't-small' }, d.quedaCents >= 0 ? `Te quedan ${formatMXN(d.quedaCents)} para ${d.daysLeft} días.` : `Te pasaste por ${formatMXN(-d.quedaCents)}.`),
            h('a', { class: 'link-btn', href: '#/ajustes' }, 'Cambiar el tope'));
          if (!d.items.length && !d.uncategorizedCents) { root.append(createEmptyState({ message: 'Aún no hay gastos este mes.', actionLabel: 'Agregar un gasto', onAction: () => app.openCapture() })); return root; }
          const items = [...d.items];
          if (d.uncategorizedCents) items.push({ id: 'none', label: 'Sin categoría', valueCents: d.uncategorizedCents, colorIndex: 8 });
          root.append(h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, 'Gasto por categoría')),
            createCategoryBars({ items, title: 'Gasto por categoría este mes', key: 'presupuestos' }).el));
          if (d.uncategorizedCents) root.append(h('a', { class: 'link-btn', href: '#/revision' }, 'Categorizar lo que falta'));
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}
