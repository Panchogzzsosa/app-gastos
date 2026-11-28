// Suscripciones y pagos recurrentes: lista con total mensual/anual, próximo cobro, cambios de importe,
// sugerencias detectadas (solo se crean si el usuario las confirma) y alta/edición/pausa/eliminación.
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheet.js';
import { createAmountField } from '../ui/amount-field.js';
import { createEmptyState, createErrorBand } from '../ui/states.js';
import { formatMXN } from '../core/money.js';
import { asyncView, textField, selectField, toast, failToast, confirmSheet, guarded } from './kit.js';
import { listRow, relDays, sectionHead, shortDate, tagEl } from './plan-kit.js';

const itemTags = (it) => [
  it.dueNow && it.active ? tagEl('clock', 'Por confirmar cobro') : null,
  it.estimated ? tagEl('tag', 'Aprox.', 'tag--info') : null,
  it.change ? tagEl('alert', 'Cambió de importe') : null,
  !it.active ? tagEl('clock', 'Pausada', 'tag--info') : null,
];

export function planSuscripcionesView(app) {
  return {
    title: 'Suscripciones', tab: 'presupuestos',
    render() {
      const v = asyncView({
        load: () => app.plan.loadRecurring({ now: app.now() }),
        build: (d, reload) => buildBody(d, reload),
      });

      function buildBody(d, reload) {
        const root = h('div', null);
        const add = () => recurringForm(null, reload);
        const none = !d.items.length && !d.paused.length && !d.income.length && !d.suggestions.length;
        if (none) {
          root.append(createEmptyState({ message: 'Aún no registras suscripciones ni pagos recurrentes. Cuando detecte cobros repetidos te los sugeriré aquí.', actionLabel: 'Agregar pago recurrente', onAction: add, iconName: 'clock' }));
          if (d.suggestionsFailed) root.append(h('p', { class: 't-small' }, 'No pude buscar sugerencias ahora.'));
          return root;
        }

        root.append(h('section', { class: 'plan-summary' },
          h('p', { class: 't-label' }, 'Al mes'),
          h('p', { class: 'plan-big' }, formatMXN(d.totals.monthlyCents)),
          h('p', { class: 't-small' }, `${formatMXN(d.totals.annualCents)} al año · ${d.totals.count} ${d.totals.count === 1 ? 'activa' : 'activas'}`),
          d.next ? h('p', { class: 't-small' }, `Próximo cobro: ${d.next.name}, ${shortDate(d.next.dueAt)} (${relDays(d.next.daysToDue)}) · ${formatMXN(d.next.amountCents)}`) : null));

        if (d.changes.length) {
          root.append(createErrorBand({
            tone: 'atencion',
            message: `${d.changes.length} ${d.changes.length === 1 ? 'pago cambió' : 'pagos cambiaron'} de importe respecto al último cargo: ${d.changes.map((c) => c.name).join(', ')}.`,
          }));
        }

        if (d.suggestions.length || d.suggestionsFailed) {
          const sec = h('section', { class: 'section' }, sectionHead('Detectados en tus gastos', 'Confirma los que sean reales'));
          if (d.suggestionsFailed) sec.append(h('p', { class: 't-small' }, 'No pude buscar sugerencias ahora.'));
          sec.append(h('ul', { class: 'plan-list' }, d.suggestions.map((sg) => suggestionRow(sg, reload))));
          root.append(sec);
        }

        if (d.items.length) {
          root.append(h('section', { class: 'section' }, sectionHead('Activas', `${d.items.length}`),
            h('ul', { class: 'mv-list' }, d.items.map((it) => listRow({
              name: it.name, meta: [it.frequencyLabel, `${shortDate(it.nextDue)} (${relDays(it.daysToDue)})`], tags: itemTags(it),
              amount: formatMXN(it.amountCents), onSelect: () => detailSheet(it, reload),
            })))));
        }
        if (d.income.length) {
          root.append(h('section', { class: 'section' }, sectionHead('Ingresos esperados'),
            h('ul', { class: 'mv-list' }, d.income.map((it) => listRow({
              name: it.name, meta: [it.frequencyLabel, `${shortDate(it.nextDue)} (${relDays(it.daysToDue)})`], tags: itemTags(it),
              amount: `+${formatMXN(it.amountCents)}`, amountTone: 'in', onSelect: () => detailSheet(it, reload),
            })))));
        }
        if (d.paused.length) {
          root.append(h('section', { class: 'section' }, sectionHead('En pausa', `${d.paused.length}`),
            h('ul', { class: 'mv-list' }, d.paused.map((it) => listRow({
              name: it.name, meta: [it.frequencyLabel], tags: itemTags(it), amount: formatMXN(it.amountCents), onSelect: () => detailSheet(it, reload),
            })))));
        }
        root.append(h('div', { class: 'section' }, h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: add }, icon('plus', { size: 'sm' }), 'Agregar pago recurrente')));
        return root;
      }

      function suggestionRow(sg, reload) {
        const dismiss = h('button', { class: 'btn', type: 'button', 'aria-label': `Descartar ${sg.name}` }, 'Descartar');
        guarded(dismiss, async () => {
          try { await app.plan.dismissSuggestion(sg.merchantNorm); toast('No te lo vuelvo a sugerir'); await reload(); } catch (e) { failToast(e); }
        });
        return h('li', { class: 'plan-sugg' },
          h('div', { class: 'mv-main' },
            h('span', { class: 'mv-name' }, sg.name),
            h('span', { class: 'mv-meta' }, `${formatMXN(sg.amountCents)} · ${sg.frequencyLabel.toLowerCase()} · ${sg.occurrences} cobros · confianza ${sg.confidenceLabel.toLowerCase()}`),
            h('span', { class: 'mv-meta' }, `Último cargo ${shortDate(sg.lastAt)}, siguiente hacia el ${shortDate(sg.nextAt)}`)),
          h('div', { class: 'plan-sugg-actions' },
            h('button', { class: 'btn btn--primary', type: 'button', 'aria-label': `Revisar y agregar ${sg.name}`, onclick: () => recurringForm({ suggestion: sg }, reload) }, 'Revisar'),
            dismiss));
      }

      /** Hoja de detalle con las acciones del pago. */
      function detailSheet(it, reload) {
        const body = h('div', { class: 'stack plan-form' },
          h('p', { class: 'plan-big' }, formatMXN(it.amountCents)),
          h('p', { class: 't-small' }, `${it.kindLabel} · ${it.frequencyLabel.toLowerCase()}${it.estimated ? ' · importe aproximado' : ''}`),
          h('p', { class: 't-small' }, `Próximo cobro: ${shortDate(it.nextDue)} (${relDays(it.daysToDue)}) · al mes ${formatMXN(it.monthlyCents)}, al año ${formatMXN(it.annualCents)}`),
          it.accountName ? h('p', { class: 't-small' }, `Cuenta: ${it.accountName}`) : null,
          it.lastCharge ? h('p', { class: 't-small' }, `Último cargo registrado: ${formatMXN(it.lastCharge.amountCents)} el ${shortDate(it.lastCharge.at)}`) : null);
        let s;
        if (it.change) {
          const use = h('button', { class: 'btn', type: 'button' }, `Usar ${formatMXN(it.change.lastCents)}`);
          guarded(use, async () => {
            try { await app.plan.applyLastCharge(it.id, { now: app.now() }); s.close('done'); toast('Importe actualizado'); await reload(); } catch (e) { failToast(e); }
          });
          body.append(createErrorBand({ tone: 'atencion', message: `Te cobraron ${formatMXN(it.change.lastCents)} (${it.change.deltaCents > 0 ? '+' : '−'}${formatMXN(Math.abs(it.change.deltaCents))}) y tienes registrado ${formatMXN(it.amountCents)}.` }), use);
        }
        if (it.active && it.kind !== 'income') {
          const charged = h('button', { class: 'btn', type: 'button' }, 'Marcar como cobrado');
          guarded(charged, async () => {
            try { await app.plan.markCharged(it.id, { now: app.now() }); s.close('done'); toast('Listo: el próximo cobro pasó al siguiente periodo'); await reload(); } catch (e) { failToast(e); }
          });
          body.append(charged);
        }
        body.append(h('button', { class: 'btn', type: 'button', onclick: () => recurringForm({ item: it }, reload) }, icon('edit', { size: 'sm' }), 'Editar'));
        const toggle = h('button', { class: 'btn', type: 'button' }, it.active ? 'Pausar' : 'Reanudar');
        guarded(toggle, async () => {
          try { await app.plan.setRecurringActive(it.id, !it.active, { now: app.now() }); s.close('done'); toast(it.active ? 'Pausada' : 'Reanudada'); await reload(); } catch (e) { failToast(e); }
        });
        body.append(toggle, h('button', {
          class: 'btn btn--danger', type: 'button',
          onclick: () => confirmSheet({
            title: 'Eliminar', message: `¿Eliminar «${it.name}»? Sus movimientos pasados se conservan; solo se quita el recordatorio.`, confirmLabel: 'Eliminar',
            onConfirm: async () => { try { await app.plan.deleteRecurring(it.id); toast('Eliminada'); await reload(); } catch (e) { failToast(e); } },
          }),
        }, 'Eliminar'));
        s = openSheet({ title: it.name, detent: 'half', content: body });
      }

      /** Formulario de alta/edición. ctx: {item} para editar, {suggestion} para confirmar una detectada, null para alta nueva. */
      async function recurringForm(ctx, reload) {
        let opts;
        try { opts = await app.plan.recurringFormOptions(); } catch (e) { failToast(e, 'No se pudo abrir el formulario.'); return; }
        const it = ctx && ctx.item;
        const sg = ctx && ctx.suggestion;
        const name = textField({ label: 'Nombre', value: it ? it.name : sg ? sg.name : '', placeholder: 'Ej. Netflix', maxlength: 80 });
        const kind = selectField({ label: 'Tipo', options: opts.kinds, value: it ? it.kind : 'subscription' });
        const amount = createAmountField({ label: 'Importe', valueCents: it ? it.amountCents : sg ? sg.amountCents : null, autofocus: !it && !sg });
        const amountKind = selectField({ label: 'El importe es', options: opts.amountKinds, value: it ? it.amountKind : 'fixed' });
        const freq = selectField({ label: 'Frecuencia', options: opts.frequencies, value: it ? it.frequency : sg ? sg.frequency : 'monthly' });
        const date = textField({ label: it ? 'Próximo cobro' : 'Primer o próximo cobro', type: 'date', value: it ? it.nextDueText : sg ? sg.nextAtText : opts.todayText });
        const account = selectField({ label: 'Cuenta (opcional)', options: opts.accounts, value: it ? (it.accountId ?? '') : sg ? (sg.accountId ?? '') : '' });
        const category = selectField({ label: 'Categoría (opcional)', options: opts.categories, value: it ? (it.categoryId ?? '') : sg ? (sg.categoryId ?? '') : '' });
        const save = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, sg ? 'Confirmar y agregar' : it ? 'Guardar cambios' : 'Agregar');
        let s;
        guarded(save, async () => {
          try {
            const fields = {
              name: name.get(), kind: kind.get(), amountCents: amount.getCents(), amountKind: amountKind.get(), frequency: freq.get(),
              firstDate: date.get(), accountId: account.get() || null, categoryId: category.get() || null,
            };
            if (it) await app.plan.saveRecurring({ ...fields, id: it.id }, { now: app.now() });
            else if (sg) await app.plan.confirmSuggestion({ ...fields, merchantNorm: sg.merchantNorm }, { now: app.now() });
            else await app.plan.saveRecurring(fields, { now: app.now() });
            s.close('saved');
            toast(it ? 'Cambios guardados' : 'Pago recurrente agregado');
            await reload();
          } catch (e) { failToast(e, 'No se pudo guardar. Revisa los datos.'); }
        });
        const intro = sg ? h('p', { class: 't-small' }, `Lo vi ${sg.occurrences} veces en tus últimos 6 meses. Revisa los datos antes de agregarlo: no se crea nada hasta que confirmes.`) : null;
        s = openSheet({
          title: it ? 'Editar pago recurrente' : sg ? 'Confirmar pago recurrente' : 'Nuevo pago recurrente', detent: 'full',
          content: h('div', { class: 'stack plan-form' }, intro, name.el, kind.el, amount.el, amountKind.el, freq.el, date.el, account.el, category.el, save),
        });
      }

      return { el: h('div', null, h('h1', { class: 't-title' }, 'Suscripciones y pagos'), v.el), destroy: v.destroy };
    },
  };
}
