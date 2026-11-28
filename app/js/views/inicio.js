// Inicio "Cuánto me queda para gastar" (wireframe A) conectado a datos reales.
import { h } from '../ui/dom.js';
import { renderInicio } from '../ui/inicio-screen.js';
import { icon } from '../ui/icons.js';
import { createEmptyState } from '../ui/states.js';
import { formatMXN } from '../core/money.js';
import { asyncView } from './kit.js';

export function inicioView(app) {
  return {
    title: 'Inicio', tab: 'inicio',
    render() {
      const v = asyncView({
        load: () => app.services.loadHome(),
        build: (d) => {
          const scr = renderInicio(
            { ...d, todayRows: d.todayRows },
            { onAssistant: () => app.openAssistant(), onSettings: () => app.go('#/ajustes'), onReview: () => app.go('#/revision'), onSelectMovement: (id) => app.openDetail(id) },
          );
          const e = d.extras;
          const extra = h('section', { class: 'section', 'aria-label': 'Saldo y pendientes' });
          extra.append(
            h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, 'Dinero')),
            h('p', null, `Saldo disponible: ${formatMXN(e.disponibleCents)}`),
            h('p', { class: 't-small' }, 'El tope del mes es un presupuesto, no tu saldo.'),
            h('p', { class: 't-small' }, `Comprometido próximo: ${formatMXN(d.committedCents)}`),
            e.ahorradoCents ? h('p', { class: 't-small' }, `Ahorrado este mes: ${formatMXN(e.ahorradoCents)}`) : null,
          );
          if (e.porClasificar.count) {
            extra.append(h('div', { class: 'notice' },
              h('div', { class: 'notice-row' },
                h('p', null, `${e.porClasificar.count} abono${e.porClasificar.count === 1 ? '' : 's'} por clasificar · ${formatMXN(e.porClasificar.totalCents)}`),
                h('a', { class: 'link-btn', href: '#/revision' }, 'Clasificar', icon('chevronRight', { size: 'sm' })))));
          }
          if (d.uncategorized.count) {
            extra.append(h('div', { class: 'notice-row' },
              h('p', { class: 't-small' }, `${d.uncategorized.count} gasto${d.uncategorized.count === 1 ? '' : 's'} sin categoría`),
              h('a', { class: 'link-btn', href: '#/revision' }, 'Categorizar', icon('chevronRight', { size: 'sm' }))));
          }
          const root = h('div', null, scr.el, extra);
          if (!e.hasAccounts) {
            root.append(createEmptyState({ message: 'Aún no hay cuentas. Créalas para que los avisos del banco se asignen solos.', actionLabel: 'Crear cuentas', onAction: () => app.go('#/bienvenida') }));
          }
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}
