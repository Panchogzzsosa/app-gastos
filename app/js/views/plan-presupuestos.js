// Presupuestos por categoría: topes con barra, gasto restante, alertas (80 % / 100 %), comparación con el mes
// anterior e historial de cumplimiento de 6 meses. Crear/editar tope en una hoja; quitar con confirmación.
import { h, catClass } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheet.js';
import { createAmountField } from '../ui/amount-field.js';
import { createProgressBar } from '../ui/progress.js';
import { createEmptyState, createErrorBand } from '../ui/states.js';
import { createMonthPicker } from '../ui/month-picker.js';
import { monthLabel, monthName } from '../ui/format.js';
import { formatMXN } from '../core/money.js';
import { localParts } from '../ledger/time.js';
import { asyncView, selectField, toast, failToast, confirmSheet, guarded } from './kit.js';
import { sectionHead, tagEl } from './plan-kit.js';

const levelTag = (it) => {
  if (it.level === 'over') return tagEl('alert', 'Excedido', 'tag--alerta');
  if (it.level === 'warn') return tagEl('alert', '80 % o más');
  return null;
};

function compareText(it) {
  if (it.prevSpentCents === 0 && it.spentCents === 0) return 'Sin gasto este mes ni el anterior.';
  if (it.deltaCents === 0) return `Igual que el mes anterior (${formatMXN(it.prevSpentCents)}).`;
  const sign = it.deltaCents > 0 ? 'Más' : 'Menos';
  return `${sign} que el mes anterior: ${formatMXN(Math.abs(it.deltaCents))} (antes ${formatMXN(it.prevSpentCents)}).`;
}

export function planPresupuestosView(app) {
  return {
    title: 'Presupuestos', tab: 'presupuestos',
    render() {
      const p = localParts(app.now());
      const current = { year: p.y, month: p.m };
      let ym = { ...current };
      const v = asyncView({
        load: () => app.plan.loadBudgets({ year: ym.year, month: ym.month, now: app.now() }),
        build: (d, reload) => buildBody(d, reload),
      });
      const picker = createMonthPicker({ ...current, max: current, onChange: (next) => { ym = next; v.reload(); } });

      function buildBody(d, reload) {
        const root = h('div', null);
        const free = d.options.filter((o) => !o.hasBudget);
        const addBtn = h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: () => budgetSheet(d, null, reload) }, icon('plus', { size: 'sm' }), 'Agregar tope');

        if (!d.items.length && !d.unbudgeted.length) {
          root.append(createEmptyState({ message: 'Aún no tienes topes por categoría. Ponle un tope a lo que más gastas.', actionLabel: 'Agregar tope', onAction: () => budgetSheet(d, null, reload), iconName: 'target' }));
          return root;
        }

        // Resumen
        if (d.items.length) {
          const t = d.totals;
          const bar = createProgressBar({
            value: t.ratio, marker: 0.8, label: 'Gasto frente a los topes del mes',
            valueText: `Gastado ${Math.round(t.ratio * 100)} % de los topes`,
          });
          root.append(h('section', { class: 'plan-summary' },
            h('p', { class: 't-label' }, 'En categorías con tope'),
            h('p', { class: 'plan-big' }, formatMXN(t.spentCents)),
            h('p', { class: 't-small' }, `de ${formatMXN(t.capCents)} · ${t.remainingCents >= 0 ? `quedan ${formatMXN(t.remainingCents)}` : `te pasaste por ${formatMXN(-t.remainingCents)}`}${d.isCurrent ? ` · ${d.daysLeft} ${d.daysLeft === 1 ? 'día' : 'días'} para fin de mes` : ''}`),
            bar.el));
        }

        // Alertas
        if (d.alerts.length) {
          root.append(h('div', { class: 'plan-alerts' }, d.alerts.map((a) => createErrorBand({ message: a.message, tone: a.level === 'over' ? 'alerta' : 'atencion' }))));
        }

        // Topes
        if (d.items.length) {
          root.append(h('section', { class: 'section' }, sectionHead('Por categoría', monthLabel(d.year, d.month)),
            h('ul', { class: 'plan-list' }, d.items.map((it) => budgetItem(it, d, reload)))));
        }

        // Gasto sin tope
        if (d.unbudgeted.length) {
          root.append(h('section', { class: 'section' }, sectionHead('Gasto sin tope', 'Toca para ponerle uno'),
            h('ul', { class: 'mv-list' }, d.unbudgeted.map((u) => h('li', null,
              h('button', { class: 'mv pressable', type: 'button', onclick: () => budgetSheet(d, { categoryId: u.categoryId, capCents: u.suggestedCapCents, isNew: true }, reload) },
                h('span', { class: ['mv-dot', catClass(u.colorIndex)], 'aria-hidden': 'true' }),
                h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, u.name), h('span', { class: 'mv-meta' }, `Sugerido: ${formatMXN(u.suggestedCapCents)} al mes`)),
                h('span', { class: 'mv-amt' }, formatMXN(u.spentCents))))))));
        }
        if (free.length) root.append(h('div', { class: 'section' }, addBtn));
        return root;
      }

      function budgetItem(it, d, reload) {
        const bar = createProgressBar({
          value: it.ratio, marker: 0.8, label: `Tope de ${it.name}`,
          valueText: `${it.name}: gastado ${Math.round(it.ratio * 100)} % del tope`,
        });
        const status = it.level === 'over'
          ? `Te pasaste por ${formatMXN(it.overCents)}`
          : `Quedan ${formatMXN(it.remainingCents)}`;
        return h('li', { class: 'plan-budget' },
          h('button', { class: 'plan-budget-head pressable', type: 'button', onclick: () => budgetSheet(d, { categoryId: it.categoryId, capCents: it.capCents, item: it }, reload) },
            h('span', { class: ['mv-dot', catClass(it.colorIndex)], 'aria-hidden': 'true' }),
            h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, it.name),
              h('span', { class: 'mv-meta' }, h('span', null, status), levelTag(it))),
            h('span', { class: 'mv-amt' }, `${formatMXN(it.spentCents)} de ${formatMXN(it.capCents)}`)),
          bar.el,
          h('p', { class: 't-small plan-note' }, compareText(it)),
          it.elapsedCount ? h('p', { class: 't-small plan-note' }, `Cumpliste ${it.metCount} de ${it.elapsedCount} ${it.elapsedCount === 1 ? 'mes' : 'meses'}.`) : null);
      }

      /** Hoja para crear (target.isNew o sin target) o editar un tope. */
      function budgetSheet(d, target, reload) {
        const editing = target && !target.isNew;
        const options = editing
          ? d.options.filter((o) => o.value === target.categoryId)
          : d.options.filter((o) => !o.hasBudget);
        if (!options.length) { toast('Todas tus categorías ya tienen tope.'); return; }
        const cat = selectField({ label: 'Categoría', options, value: target ? target.categoryId : options[0].value });
        if (editing) cat.select.disabled = true;
        const amount = createAmountField({ label: 'Tope mensual', valueCents: target ? target.capCents : null, autofocus: !editing });
        const save = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, editing ? 'Guardar cambios' : 'Guardar tope');
        let s;
        guarded(save, async () => {
          try {
            await app.plan.saveBudget({ categoryId: Number(cat.get()), capCents: amount.getCents() });
            s.close('saved');
            toast(editing ? 'Tope actualizado' : 'Tope guardado');
            await reload();
          } catch (e) { failToast(e, 'No se pudo guardar el tope.'); }
        });
        const body = h('div', { class: 'stack plan-form' }, cat.el, amount.el);
        if (editing && target.item) body.append(historyBlock(target.item));
        body.append(save);
        if (editing) {
          body.append(h('button', {
            class: 'btn btn--danger', type: 'button',
            onclick: () => confirmSheet({
              title: 'Quitar tope', message: `¿Quitar el tope de «${target.item.name}»? Tu gasto y tus movimientos no cambian.`, confirmLabel: 'Quitar',
              onConfirm: async () => { try { await app.plan.removeBudget(target.categoryId); toast('Tope quitado'); await reload(); } catch (e) { failToast(e); } },
            }),
          }, 'Quitar tope'));
        }
        s = openSheet({ title: editing ? `Tope de ${target.item.name}` : 'Nuevo tope', detent: 'full', content: body });
      }

      function historyBlock(it) {
        return h('section', { class: 'plan-history' }, sectionHead('Últimos 6 meses'),
          h('ul', { class: 'mv-list' }, it.history.map((m) => h('li', { class: 'mv' },
            h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, `${monthName(m.month)[0].toUpperCase()}${monthName(m.month).slice(1)} ${m.year}`),
              h('span', { class: 'mv-meta' }, m.partial ? tagEl('clock', 'En curso', 'tag--info') : m.met ? tagEl('check', 'Cumplido', 'tag--info') : tagEl('alert', 'Excedido', 'tag--alerta'))),
            h('span', { class: 'mv-amt' }, formatMXN(m.spentCents))))),
          h('p', { class: 't-small plan-note' }, 'Se compara con el tope actual.'));
      }

      return { el: h('div', null, h('h1', { class: 't-title' }, 'Presupuestos'), picker.el, v.el), destroy: v.destroy };
    },
  };
}
