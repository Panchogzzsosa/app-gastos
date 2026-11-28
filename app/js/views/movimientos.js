// Movimientos: búsqueda, filtros (fecha/cuenta/categoría/monto/estado), lista por día y selector de mes.
import { h, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { createDayGroup } from '../ui/movement-row.js';
import { createMonthPicker } from '../ui/month-picker.js';
import { createEmptyState, createErrorBand } from '../ui/states.js';
import { createChipRow } from '../ui/chip.js';
import { openSheet } from '../ui/sheet.js';
import { formatMXN } from '../core/money.js';
import { localParts } from '../ledger/time.js';
import { parseMoneyInput } from '../app/lib.js';
import { selectField, textField, loadingBlock } from './kit.js';

export const STATE_OPTIONS = [
  { id: 'activos', label: 'Todos' }, { id: 'revisar', label: 'Por revisar' }, { id: 'pendientes', label: 'Pendientes' },
  { id: 'sin_categoria', label: 'Sin categoría' }, { id: 'eliminados', label: 'Eliminados' },
];

export function movimientosView(app) {
  return {
    title: 'Movimientos', tab: 'movimientos',
    render(ctx) {
      const now = app.now();
      const p = localParts(now);
      const f = { year: p.y, month: p.m, text: '', accountId: null, categoryId: null, minCents: null, maxCents: null, state: ctx?.query?.estado || 'activos', limit: 50 };
      let opts = null;
      let seq = 0;
      const list = h('div', { 'aria-live': 'polite' });
      const summary = h('p', { class: 't-small' });
      const filterBtn = h('button', { class: 'btn', type: 'button', 'aria-haspopup': 'dialog' }, icon('tag', { size: 'sm' }), 'Filtros');
      const search = h('input', { class: 'input', type: 'search', placeholder: 'Buscar comercio o nota', 'aria-label': 'Buscar movimientos', autocomplete: 'off' });
      const picker = createMonthPicker({ year: f.year, month: f.month, max: { year: p.y, month: p.m }, onChange: ({ year, month }) => { f.year = year; f.month = month; f.limit = 50; load(); } });

      async function load() {
        const my = ++seq;
        const sk = loadingBlock();
        const timer = setTimeout(() => { if (my === seq) { clear(list); list.appendChild(sk); } }, 300);
        try {
          const r = await app.services.loadMovements({ ...f, minCents: f.minCents ?? undefined, maxCents: f.maxCents ?? undefined, accountId: f.accountId ?? undefined, categoryId: f.categoryId ?? undefined, now });
          clearTimeout(timer);
          if (my !== seq) return;
          clear(list);
          summary.textContent = `${r.total} movimiento${r.total === 1 ? '' : 's'} · Gasto del mes ${formatMXN(r.totals.spendCents)}${r.totals.incomeCents ? ` · Ingresos ${formatMXN(r.totals.incomeCents)}` : ''}`;
          filterBtn.textContent = '';
          filterBtn.append(icon('tag', { size: 'sm' }), r.filtersActive ? 'Filtros activos' : 'Filtros');
          if (!r.groups.length) {
            list.appendChild(r.filtersActive
              ? createEmptyState({ message: 'Ningún movimiento coincide con tu búsqueda.', actionLabel: 'Quitar filtros', onAction: () => { reset(); load(); } })
              : createEmptyState({ message: 'Aún no hay movimientos este mes.', actionLabel: 'Agregar el primero', onAction: () => app.openCapture() }));
            return;
          }
          for (const g of r.groups) {
            list.appendChild(createDayGroup({ label: g.label, subtotalCents: g.subtotalCents, rows: g.rows.map((row) => ({ ...row, onSelect: (id) => app.openDetail(id) })) }));
          }
          if (r.hasMore) list.appendChild(h('button', { class: 'btn btn--block', type: 'button', onclick: () => { f.limit += 50; load(); } }, `Ver más (${r.shown} de ${r.total})`));
        } catch {
          clearTimeout(timer);
          if (my !== seq) return;
          clear(list);
          list.appendChild(createErrorBand({ message: 'No se pudieron cargar los movimientos. Tus datos siguen guardados.', onAction: load }));
        }
      }
      function reset() { Object.assign(f, { text: '', accountId: null, categoryId: null, minCents: null, maxCents: null, state: 'activos', limit: 50 }); search.value = ''; }

      let t = 0;
      search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { f.text = search.value; f.limit = 50; load(); }, 250); });
      filterBtn.addEventListener('click', async () => {
        opts = opts || await app.services.filterOptions();
        const acc = selectField({ label: 'Cuenta', value: f.accountId ?? '', options: [{ value: '', label: 'Todas' }, ...opts.accounts.map((a) => ({ value: a.id, label: a.name }))] });
        const cat = selectField({ label: 'Categoría', value: f.categoryId ?? '', options: [{ value: '', label: 'Todas' }, ...opts.categories.map((c) => ({ value: c.id, label: c.label }))] });
        const min = textField({ label: 'Monto mínimo', inputmode: 'decimal', placeholder: '0.00', value: f.minCents != null ? String(f.minCents / 100) : '' });
        const max = textField({ label: 'Monto máximo', inputmode: 'decimal', placeholder: 'Sin límite', value: f.maxCents != null ? String(f.maxCents / 100) : '' });
        const state = createChipRow({ items: STATE_OPTIONS, selectedId: f.state, label: 'Estado', wrap: true });
        const s = openSheet({
          title: 'Filtros', detent: 'full',
          content: h('div', { class: 'stack' }, acc.el, cat.el, min.el, max.el, h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Estado'), state.el),
            h('p', { class: 't-small' }, 'El mes se cambia con las flechas de arriba.'),
            h('div', { class: 'review-actions' },
              h('button', { class: 'btn btn--primary', type: 'button', onclick: () => {
                f.accountId = acc.get() === '' ? null : Number(acc.get());
                f.categoryId = cat.get() === '' ? null : Number(cat.get());
                f.minCents = parseMoneyInput(min.get());
                f.maxCents = parseMoneyInput(max.get());
                f.state = state.value() || 'activos'; f.limit = 50;
                s.close('apply'); load();
              } }, 'Aplicar'),
              h('button', { class: 'btn', type: 'button', onclick: () => { reset(); s.close('reset'); load(); } }, 'Limpiar'))),
        });
      });

      const el = h('div', null,
        h('h1', { class: 't-title' }, 'Movimientos'),
        picker.el,
        h('div', { class: 'stack' }, search, h('div', { class: 'notice-row' }, summary, filterBtn)),
        list);
      load();
      return { el, destroy() { seq = -1; clearTimeout(t); } };
    },
  };
}
