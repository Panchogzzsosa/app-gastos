// Tarjetas de crédito: resumen por tarjeta (ciclo, corte, límite de pago, crédito disponible) y detalle de MSI
// con alta de plan desde una compra, modo por plan (gasto completo hoy / mensualidad) y mensualidades pendientes.
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheet.js';
import { createProgressBar } from '../ui/progress.js';
import { createEmptyState, createErrorBand } from '../ui/states.js';
import { formatMXN, allocate } from '../core/money.js';
import { asyncView, selectField, segmented, textField, toast, failToast, confirmSheet, guarded } from './kit.js';
import { backLink, listRow, longDate, plural, relDays, sectionHead, shortDate, tagEl } from './plan-kit.js';

const STATUS_TAG = {
  overdue: (c) => tagEl('alert', c.statusLabel, 'tag--alerta'),
  due_soon: (c) => tagEl('alert', c.statusLabel),
  ok: (c) => tagEl('clock', c.statusLabel, 'tag--info'),
  paid: (c) => tagEl('check', c.statusLabel, 'tag--info'),
  setup: (c) => tagEl('alert', c.statusLabel),
};
const MONTH_CHOICES = [3, 6, 9, 12, 15, 18, 24, 36, 48].map((n) => ({ value: n, label: `${n} meses` }));
const MODE_ITEMS = [{ id: 'total_now', label: 'Gasto completo hoy' }, { id: 'monthly', label: 'Mensualidad por mes' }];
const STATE_TAG = {
  paid: () => tagEl('check', 'Pagada', 'tag--info'),
  billed: () => tagEl('clock', 'Facturada', 'tag--info'),
  pending: () => tagEl('clock', 'Pendiente'),
};

function usageBar(c) {
  if (c.usedRatio == null) return null;
  return createProgressBar({
    value: c.usedRatio, marker: 0.8, label: `Crédito usado de ${c.name}`,
    valueText: `Usado ${Math.round(c.usedRatio * 100)} % del límite`,
  }).el;
}

export function planTarjetasView(app) {
  return {
    title: 'Tarjetas', tab: 'presupuestos',
    render() {
      const v = asyncView({
        load: () => app.plan.loadCards({ now: app.now() }),
        build: (d) => {
          const root = h('div', null);
          if (!d.cards.length) {
            root.append(createEmptyState({
              message: 'No tienes tarjetas de crédito registradas. Agrega una cuenta de tipo tarjeta de crédito con su corte y fecha límite.',
              actionLabel: 'Ir a cuentas', onAction: () => app.go('#/cuentas'), iconName: 'list',
            }));
            return root;
          }
          root.append(h('section', { class: 'plan-summary' },
            h('p', { class: 't-label' }, 'Debes en tarjetas'),
            h('p', { class: 'plan-big' }, formatMXN(d.totals.debtCents)),
            h('p', { class: 't-small' }, `Para no pagar intereses: ${formatMXN(d.totals.noInterestCents)}${d.totals.msiPendingCents ? ` · MSI pendientes ${formatMXN(d.totals.msiPendingCents)}` : ''}`)));
          root.append(h('ul', { class: 'plan-list section' }, d.cards.map((c) => h('li', null,
            h('a', { class: 'plan-card pressable', href: `#/tarjetas/${c.id}` },
              h('span', { class: 'mv-main' },
                h('span', { class: 'mv-name' }, c.last4 ? `${c.name} · *${c.last4}` : c.name),
                h('span', { class: 'mv-meta' }, STATUS_TAG[c.status](c))),
              h('span', { class: 'plan-card-lines' },
                h('span', null, `Debes ${formatMXN(c.debtCents)}${c.availableCents != null ? ` · disponible ${formatMXN(c.availableCents)}` : ''}`),
                c.cycle ? h('span', null, `Pago sin intereses ${formatMXN(c.cycle.noInterestPaymentCents)} · límite ${shortDate(c.cycle.dueDate)}`) : null,
                c.msi.activeCount ? h('span', null, `${c.msi.activeCount} ${plural(c.msi.activeCount, 'plan a meses', 'planes a meses')} · pendiente ${formatMXN(c.msi.pendingCents)}`) : null),
              usageBar(c))))));
          return root;
        },
      });
      return { el: h('div', null, h('h1', { class: 't-title' }, 'Tarjetas de crédito'), v.el), destroy: v.destroy };
    },
  };
}

export function planTarjetaDetalleView(app) {
  return {
    title: 'Tarjeta', tab: 'presupuestos',
    render(ctx) {
      const id = Number(ctx.params.id);
      const v = asyncView({
        load: () => app.plan.loadCardDetail(id, { now: app.now() }),
        build: (c, reload) => buildCard(c, reload),
      });

      function row(name, value, hint) {
        return h('li', { class: 'mv' }, h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, name), hint ? h('span', { class: 'mv-meta' }, hint) : null), h('span', { class: 'mv-amt' }, value));
      }

      function buildCard(c, reload) {
        if (!c) return createEmptyState({ message: 'Esa tarjeta no existe o ya no es de crédito.', actionLabel: 'Ver tarjetas', onAction: () => app.go('#/tarjetas') });
        const cy = c.cycle;
        const root = h('div', null,
          backLink('#/tarjetas', 'Tarjetas'),
          h('h1', { class: 't-title' }, c.last4 ? `${c.name} · *${c.last4}` : c.name),
          h('p', { class: 'mv-meta' }, STATUS_TAG[c.status](c)),
          usageBar(c));
        if (!cy) {
          root.append(createErrorBand({ tone: 'atencion', message: 'Falta el día de corte y el día límite de pago. Sin ellos no puedo calcular tu ciclo ni los pagos.', actionLabel: 'Editar tarjeta', onAction: () => app.go(`#/cuentas/${c.id}`) }));
        }
        const rows = [
          row('Deuda actual', formatMXN(c.debtCents)),
          c.limitCents != null ? row('Crédito disponible', formatMXN(c.availableCents), `Límite ${formatMXN(c.limitCents)}`) : null,
        ];
        if (cy) {
          rows.push(
            row('Último corte', shortDate(cy.lastCut), `Próximo corte: ${shortDate(cy.nextCut)}`),
            row('Fecha límite de pago', shortDate(cy.dueDate), cy.noInterestPaymentCents > 0 ? relDays(cy.daysToDue) : 'Estado pagado'),
            row('Pago para no generar intereses', formatMXN(cy.noInterestPaymentCents), `Estado al corte: ${formatMXN(cy.statementCents)}`),
            row('Pago mínimo (estimado)', formatMXN(cy.minPaymentCents), 'Estimación; confirma con tu estado de cuenta'),
          );
          if (cy.paidAfterCutCents > 0) rows.push(row('Pagado desde el corte', formatMXN(cy.paidAfterCutCents)));
        }
        root.append(h('section', { class: 'section' }, sectionHead('Ciclo actual'), h('ul', { class: 'mv-list' }, rows)));

        // MSI
        const msi = h('section', { class: 'section' }, sectionHead('Compras a meses', c.msi.activeCount ? `${formatMXN(c.msi.pendingCents)} pendientes` : undefined));
        if (!c.plans.length) {
          msi.append(createEmptyState({ message: 'Aún no hay compras a meses sin intereses en esta tarjeta.', iconName: 'tag' }));
        } else {
          msi.append(h('ul', { class: 'mv-list' }, c.plans.map((p) => listRow({
            name: p.merchant,
            meta: [`${p.months} meses`, p.finished ? 'Liquidado' : `${p.pendingCount} ${plural(p.pendingCount, 'pendiente', 'pendientes')}`, p.modeLabel],
            tags: p.finished ? [tagEl('check', 'Liquidado', 'tag--info')] : [],
            amount: formatMXN(p.monthlyCents), onSelect: () => planSheet(c, p, reload),
          }))));
        }
        msi.append(h('div', { class: 'plan-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => candidatesSheet(c, reload) }, icon('plus', { size: 'sm' }), 'Convertir una compra a meses')));
        root.append(msi);
        return root;
      }

      /** Detalle de un plan: mensualidades, modo y eliminación. */
      function planSheet(c, p, reload) {
        const note = h('p', { class: 't-small', 'aria-live': 'polite' }, p.countingNote);
        const mode = segmented({
          label: 'Cómo contar este plan', items: MODE_ITEMS, value: p.mode,
          onChange: async (next) => {
            try {
              const r = await app.plan.setPlanMode(p.id, next, { now: app.now() });
              note.textContent = r.countingNote;
              toast('Modo actualizado');
              await reload();
            } catch (e) { mode.set(p.mode); failToast(e, 'No se pudo cambiar el modo.'); }
          },
        });
        const del = h('button', {
          class: 'btn btn--danger', type: 'button',
          onclick: () => confirmSheet({
            title: 'Quitar plan a meses', message: `¿Quitar el plan de «${p.merchant}»? La compra se conserva en tus movimientos; solo se elimina el calendario de mensualidades.`, confirmLabel: 'Quitar',
            onConfirm: async () => { try { await app.plan.deletePlan(p.id); toast('Plan quitado'); await reload(); } catch (e) { failToast(e); } },
          }),
        }, 'Quitar plan');
        openSheet({
          title: p.merchant, detent: 'full',
          content: h('div', { class: 'stack plan-form' },
            h('p', { class: 'plan-big' }, formatMXN(p.monthlyCents)),
            h('p', { class: 't-small' }, `${p.months} mensualidades · total ${formatMXN(p.totalCents)} · comprado el ${longDate(p.startDate)}`),
            h('p', { class: 't-small' }, `${p.billedCount} facturadas, ${p.paidCount} con fecha de pago cumplida, ${p.pendingCount} pendientes (${formatMXN(p.pendingCents)}).`),
            mode.el, note,
            sectionHead('Mensualidades'),
            h('ul', { class: 'mv-list' }, p.schedule.map((i) => listRow({
              name: `Mensualidad ${i.n} de ${p.months}`, meta: [`Corte ${shortDate(i.cutDate)}`, `pago ${shortDate(i.dueDate)}`],
              tags: [STATE_TAG[i.state]()], amount: formatMXN(i.amountCents),
            }))),
            del),
        });
      }

      /** Compras recientes de la tarjeta que aún no tienen plan. */
      function candidatesSheet(c, reload) {
        const body = h('div', { class: 'stack' });
        if (!c.candidates.length) body.append(createEmptyState({ message: 'No hay compras recientes sin plan en esta tarjeta.', iconName: 'inbox' }));
        else {
          body.append(h('p', { class: 't-small' }, 'Elige la compra que pagaste a meses sin intereses.'),
            h('ul', { class: 'mv-list' }, c.candidates.map((m) => listRow({
              name: m.merchant, meta: [shortDate(m.occurredAt)], amount: formatMXN(m.amountCents), onSelect: () => planForm(c, m, reload),
            }))));
        }
        openSheet({ title: 'Convertir a meses', detent: 'half', content: body });
      }

      function planForm(c, m, reload) {
        const months = selectField({ label: 'Plazo', options: MONTH_CHOICES, value: 12 });
        const mode = segmented({ label: 'Cómo contar este plan', items: MODE_ITEMS, value: 'total_now' });
        const merchant = textField({ label: 'Nombre del plan', value: m.merchant, maxlength: 60 });
        const preview = h('p', { class: 't-small', 'aria-live': 'polite' });
        const paint = () => {
          const n = Number(months.get());
          preview.textContent = `${n} mensualidades de ${formatMXN(allocate(m.amountCents, Array(n).fill(1))[0])} (compra de ${formatMXN(m.amountCents)}).`;
        };
        months.select.addEventListener('change', paint);
        paint();
        const save = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Crear plan');
        let s;
        guarded(save, async () => {
          try {
            await app.plan.createPlanFromMovement(m.id, { months: Number(months.get()), mode: mode.get(), merchant: merchant.get() }, { now: app.now() });
            s.close('saved');
            toast('Plan a meses creado');
            await reload();
          } catch (e) { failToast(e, 'No se pudo crear el plan.'); }
        });
        s = openSheet({
          title: 'Plan a meses', detent: 'full',
          content: h('div', { class: 'stack plan-form' }, h('p', { class: 'plan-big' }, formatMXN(m.amountCents)), months.el, preview, merchant.el, mode.el,
            h('p', { class: 't-small' }, 'Gasto completo hoy: la compra entera cuenta en el mes de la compra. Mensualidad por mes: cada mensualidad cuenta en el mes en que se factura. Nunca se cuentan las dos.'),
            save),
        });
      }

      return { el: v.el, destroy: v.destroy };
    },
  };
}
