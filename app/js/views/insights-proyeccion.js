// Proyección de saldo a 30/60/90 días con los compromisos ya conocidos.
import { h } from '../ui/dom.js';
import { createEmptyState } from '../ui/states.js';
import { formatMXN } from '../core/money.js';
import { asyncView } from './kit.js';
import { createLineChart } from './insights-charts.js';
import { backLink, pageHead, section, stat, statRow, note, projectionTag, dataTable, fmtDate, fmtDelta } from './insights-ui.js';

const KIND = { recurring: 'Recurrente', income: 'Ingreso', card_payment: 'Pago de tarjeta', msi: 'Mensualidad MSI' };

export function proyeccionView(app) {
  return {
    title: 'Proyección', tab: 'inicio',
    render() {
      const v = asyncView({
        load: () => app.insights.loadForecast({ now: app.now() }),
        build: (f) => {
          const root = h('div', null, backLink('#/inicio', 'Inicio'), pageHead('Proyección de saldo', 'Cuánto tendrías disponible en 30, 60 y 90 días.'), projectionTag('Proyección, no es saldo real'));
          if (!f.accounts.length) { root.append(createEmptyState({ message: 'Necesitas una cuenta de efectivo, débito o cheques para proyectar tu saldo.', actionLabel: 'Ver cuentas', onAction: () => app.go('#/cuentas') })); return root; }
          root.append(h('p', { class: 'review-amount' }, formatMXN(f.startBalanceCents)), h('p', { class: 't-small' }, `Disponible hoy en ${f.accounts.map((a) => a.name).join(', ')}`));
          root.append(statRow(...f.horizons.map((x) => stat({ label: `En ${x.days} días`, value: formatMXN(x.projectedCents), hint: `${fmtDelta(x.projectedCents - f.startBalanceCents)} · mínimo ${formatMXN(x.minBalanceCents)}`, tone: x.goesNegative ? 'alerta' : undefined }))));
          const neg = f.horizons.find((x) => x.goesNegative);
          if (neg) root.append(note(`Ojo: el saldo baja de cero alrededor del ${fmtDate(neg.minAt)} (llegaría a ${formatMXN(neg.minBalanceCents)}). Revisa esos pagos con tiempo.`, { tone: 'atencion' }));
          if (!f.knownEventCount) root.append(note('No hay compromisos registrados en los próximos 90 días; el saldo proyectado es el de hoy. Agrega suscripciones y pagos recurrentes para afinarla.'));
          root.append(section('Saldo día a día', '90 días', createLineChart({ series: [{ id: 's', label: 'Saldo proyectado', values: f.series.map((p) => p.balanceCents), dash: true }], xFirst: 'Hoy', xLast: 'Día 90', title: 'Saldo disponible proyectado', summary: `De ${formatMXN(f.startBalanceCents)} a ${formatMXN(f.horizons[2].projectedCents)} en 90 días.`,
            tableHeaders: ['Horizonte', 'Saldo proyectado', 'Mínimo'], tableRows: [['Hoy', formatMXN(f.startBalanceCents), '—'], ...f.horizons.map((x) => [`${x.days} días`, formatMXN(x.projectedCents), formatMXN(x.minBalanceCents)])] }).el));
          root.append(section('Próximos movimientos conocidos', String(f.knownEventCount), f.upcoming.length
            ? dataTable({ caption: 'Compromisos que mueven tu saldo', headers: ['Concepto', 'Fecha', 'Monto'], rows: f.upcoming.map((e) => [`${e.label} (${KIND[e.kind] ?? e.kind})`, fmtDate(e.at), fmtDelta(e.deltaCents)]), numericFrom: 2 })
            : h('p', { class: 't-small' }, 'Nada programado.')));
          root.append(section('Qué incluye', null, ...f.caveats.map((c) => note(c))));
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}
