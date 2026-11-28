// Calendario financiero: vista mensual (cada día con su número de eventos, no solo color) y lista de los próximos 30 días.
import { h } from '../ui/dom.js';
import { createEmptyState } from '../ui/states.js';
import { createMonthPicker } from '../ui/month-picker.js';
import { monthLabel, monthName } from '../ui/format.js';
import { formatMXN } from '../core/money.js';
import { localParts } from '../ledger/time.js';
import { asyncView } from './kit.js';
import { listRow, plural, sectionHead, tagEl, weekdayDate } from './plan-kit.js';

const DOW_HEAD = [['L', 'lunes'], ['M', 'martes'], ['M', 'miércoles'], ['J', 'jueves'], ['V', 'viernes'], ['S', 'sábado'], ['D', 'domingo']];
const EVENT_ICON = { card_payment: 'alert', card_due: 'alert', card_cut: 'list', installment: 'tag', income: 'plus', goal: 'target' };

function eventRow(e) {
  const amount = e.amountCents == null ? undefined
    : e.direction === 'in' ? `+${formatMXN(e.amountCents)}`
      : e.direction === 'out' ? `−${formatMXN(e.amountCents)}` : formatMXN(e.amountCents);
  const tags = [
    tagEl(EVENT_ICON[e.type] ?? 'clock', e.typeLabel, e.overdue ? 'tag--alerta' : 'tag--info'),
    e.overdue ? tagEl('alert', 'Vencido', 'tag--alerta') : null,
    e.estimated ? tagEl('tag', 'Aprox.', 'tag--info') : null,
  ];
  return listRow({ name: e.label, tags, amount, amountTone: e.direction === 'in' ? 'in' : undefined, href: e.href || undefined });
}

export function planCalendarioView(app) {
  return {
    title: 'Calendario', tab: 'presupuestos',
    render() {
      const p = localParts(app.now());
      let ym = { year: p.y, month: p.m };
      let selected = null; // 'YYYY-MM-DD' del día elegido
      const v = asyncView({
        load: () => app.plan.loadCalendar({ year: ym.year, month: ym.month, now: app.now() }),
        build: (d) => buildBody(d),
      });
      const picker = createMonthPicker({ ...ym, onChange: (next) => { ym = next; selected = null; v.reload(); } });

      const isPastMonth = (d) => { const c = localParts(app.now()); return d.year * 12 + d.month < c.y * 12 + c.m; };

      function buildBody(d) {
        const root = h('div', null);
        const detail = h('div', { class: 'cal-detail', 'aria-live': 'polite' });
        const cells = new Map();
        function showDay(day) {
          selected = day.dayKey;
          for (const [k, b] of cells) b.setAttribute('aria-pressed', String(k === selected));
          detail.textContent = '';
          detail.append(h('h2', { class: 't-label' }, `${weekdayDate(day.at)}${day.isToday ? ' · hoy' : ''}`));
          if (!day.events.length) detail.append(h('p', { class: 't-small' }, 'Sin pagos ni fechas este día.'));
          else detail.append(h('ul', { class: 'mv-list' }, day.events.map(eventRow)));
        }

        const t = d.totals;
        root.append(h('section', { class: 'plan-summary' },
          h('p', { class: 't-label' }, `${monthLabel(d.year, d.month)}`),
          h('p', { class: 'plan-big' }, formatMXN(t.outCents)),
          h('p', { class: 't-small' }, `Salidas previstas${t.inCents ? ` · entradas esperadas ${formatMXN(t.inCents)}` : ''}`),
          t.installmentsCents ? h('p', { class: 't-small' }, `Mensualidades MSI del mes: ${formatMXN(t.installmentsCents)} (ya van dentro del pago de la tarjeta; no se suman).`) : null,
          isPastMonth(d) ? h('p', { class: 't-small' }, 'En meses pasados solo se muestran cortes y fechas límite.') : null));

        // Cuadrícula (semana de lunes a domingo)
        const head = h('div', { class: 'cal-head', 'aria-hidden': 'true' }, DOW_HEAD.map(([l]) => h('span', null, l)));
        const grid = h('ul', { class: 'cal-grid', 'aria-label': `Días de ${monthLabel(d.year, d.month)}` });
        for (const day of d.days) {
          const label = `${day.day} de ${monthName(d.month)}: ${day.count ? `${day.count} ${plural(day.count, 'evento', 'eventos')}` : 'sin eventos'}${day.isToday ? ', hoy' : ''}`;
          const btn = h('button', { class: ['cal-day', day.isToday && 'is-today', day.count && 'has-events'], type: 'button', 'aria-label': label, 'aria-pressed': 'false', onclick: () => showDay(day) },
            h('span', { class: 'cal-n' }, String(day.day)),
            day.count ? h('span', { class: ['cal-count', day.outCents ? 'cal-count--out' : day.inCents ? 'cal-count--in' : ''], 'aria-hidden': 'true' }, String(day.count)) : null);
          if (day.isToday) btn.setAttribute('aria-current', 'date');
          cells.set(day.dayKey, btn);
          grid.append(h('li', { class: day.day === 1 && d.firstOffset ? `cal-off-${d.firstOffset}` : '' }, btn));
        }
        root.append(h('div', { class: 'cal' }, head, grid));
        root.append(detail);
        const initial = d.days.find((x) => x.dayKey === selected) || d.days.find((x) => x.isToday) || null;
        if (initial) showDay(initial);
        else detail.append(h('p', { class: 't-small' }, 'Toca un día para ver sus pagos y fechas.'));

        // Próximos 30 días
        const up = d.upcoming;
        const sec = h('section', { class: 'section' }, sectionHead(`Próximos ${up.days} días`, up.outCents ? `Salen ${formatMXN(up.outCents)}` : undefined));
        if (!up.groups.length) {
          sec.append(createEmptyState({ message: 'No hay pagos ni fechas importantes en los próximos 30 días.', iconName: 'clock' }));
        } else {
          for (const g of up.groups) {
            sec.append(h('section', { class: 'day-group', 'aria-label': g.overdue ? 'Vencidos' : weekdayDate(g.dueAt) },
              h('div', { class: 'day-head' }, h('h3', null, g.overdue ? 'Vencidos' : weekdayDate(g.dueAt))),
              h('ul', { class: 'mv-list' }, g.events.map(eventRow))));
          }
        }
        root.append(sec);
        return root;
      }

      return { el: h('div', null, h('h1', { class: 't-title' }, 'Calendario'), picker.el, v.el), destroy: v.destroy };
    },
  };
}
