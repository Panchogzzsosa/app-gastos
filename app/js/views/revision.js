// Revisión de movimientos dudosos: cola de review_items + gastos sin categoría, una tarjeta a la vez.
import { h, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { createReviewCard } from '../ui/review-card.js';
import { createChipRow } from '../ui/chip.js';
import { createEmptyState, createErrorBand } from '../ui/states.js';
import { formatMXN } from '../core/money.js';
import { selectField, toast, failToast, loadingBlock } from './kit.js';
import { openMovementDetail } from './detalle.js';

export function revisionView(app) {
  return {
    title: 'Revisión', tab: 'inicio',
    render() {
      const svc = app.services;
      const host = h('div', null);
      let data = null;
      let i = 0;
      let alive = true;

      async function load() {
        clear(host); host.appendChild(loadingBlock());
        try { data = await svc.loadReviewQueue({ now: app.now() }); i = 0; paint(); } catch {
          clear(host); host.appendChild(createErrorBand({ message: 'No se pudo cargar la cola de revisión.', onAction: load }));
        }
      }
      function advance(removed = true) {
        if (removed) data.items.splice(i, 1);
        if (i >= data.items.length) i = Math.max(0, data.items.length - 1);
        if (alive) paint();
        app.refreshBadges();
      }
      async function afterConfirm(r, label = 'Confirmado') {
        toast(label, 'info', r && r.suggestion ? {
          durationMs: 8000, actionLabel: 'Crear regla',
          onAction: async () => { try { await svc.createLearnedRule(r.suggestion); toast(`Regla creada: ${r.suggestion.match.merchantEquals} → ${r.suggestion.categoryName}`); } catch (e) { failToast(e); } },
        } : {});
        advance(true);
      }

      function incomeCard(it) {
        let type = it.movement.income_type === 'unclassified' ? null : it.movement.income_type;
        const chips = createChipRow({ items: data.incomeTypes, selectedId: type, label: 'Qué fue este ingreso', onChange: (v) => { type = v; } });
        const acc = it.needsAccount ? selectField({ label: '¿De qué cuenta es?', options: [{ value: '', label: 'Elige una cuenta' }, ...data.accounts.map((a) => ({ value: a.id, label: a.name }))] }) : null;
        const btn = (cls, text, fn) => h('button', { class: ['btn', cls], type: 'button', onclick: fn }, text);
        return h('article', { class: 'review', 'aria-label': 'Ingreso por clasificar' },
          h('p', { class: 't-small' }, `${i + 1} de ${data.items.length}`),
          h('div', { class: 'review-reason' }, icon('alert'), h('p', null, it.reasonText)),
          h('div', null, h('p', { class: 'review-merchant' }, it.merchant), h('p', { class: 'review-amount' }, `+${formatMXN(it.movement.amount_cents)}`), h('p', { class: 't-small' }, it.meta)),
          h('div', null, h('p', { class: 'field-label' }, 'Tipo de ingreso'), chips.el),
          acc ? acc.el : null,
          h('div', { class: 'review-actions' },
            btn('btn--primary', 'Confirmar', async () => {
              try {
                if (!type && it.movement.income_type === 'unclassified') throw new RangeError('Elige qué fue este ingreso.');
                if (acc && acc.get() === '') throw new RangeError('Elige la cuenta.');
                await afterConfirm(await svc.confirmReview(it, { incomeType: type, accountId: acc ? Number(acc.get()) : null, now: app.now() }));
              } catch (e) { failToast(e); }
            }),
            btn('', 'Editar', () => openMovementDetail(app, it.movement.id, { onChanged: load })),
            btn('', 'Es duplicado', () => duplicate(it)),
            btn('', 'Es transferencia propia', () => own(it)),
            btn('btn--block', 'Crear regla', async () => {
              try {
                if (!type || type === 'refund') throw new RangeError('Elige sueldo, préstamo u otro para crear la regla.');
                const r = await svc.createRuleFromMovement(it.movement.id, { incomeType: type, now: app.now() });
                await svc.confirmReview(it, { incomeType: type, accountId: acc && acc.get() ? Number(acc.get()) : null, now: app.now() });
                toast(`Regla creada para ${r.rule.match.merchantEquals}`); advance(true);
              } catch (e) { failToast(e); }
            })));
      }

      async function duplicate(it) {
        try {
          const undo = await svc.markDuplicate(it, { now: app.now() });
          advance(true);
          toast('Marcado como duplicado', 'info', { actionLabel: 'Deshacer', onAction: async () => { try { await svc.restore(undo); await load(); } catch (e) { failToast(e); } } });
        } catch (e) { failToast(e); }
      }
      async function own(it) {
        const other = data.accounts.filter((a) => a.id !== it.movement.account_id);
        const sel = selectField({ label: 'Contraparte', options: [{ value: '', label: 'No la registro' }, ...other.map((a) => ({ value: a.id, label: a.name }))] });
        const wrap = h('div', { class: 'stack' }, sel.el,
          h('div', { class: 'review-actions' },
            h('button', { class: 'btn btn--primary', type: 'button', onclick: async () => {
              try { await svc.markOwnTransfer(it.movement.id, { otherAccountId: sel.get() === '' ? null : Number(sel.get()), now: app.now() }); toast('Marcado como transferencia propia'); advance(true); } catch (e) { failToast(e); }
            } }, 'Confirmar traspaso'),
            h('button', { class: 'btn', type: 'button', onclick: () => paint() }, 'Cancelar')));
        clear(host); host.append(h('h1', { class: 't-title' }, 'Transferencia propia'), h('p', null, 'No cuenta como gasto ni ingreso. Si eliges la otra cuenta se crea la pata contraria.'), wrap);
      }

      function expenseCard(it) {
        const card = createReviewCard({
          merchant: it.merchant, amountCents: it.movement.amount_cents, meta: it.meta, reason: it.reasonText,
          categories: data.categories, suggestedId: it.suggestedCategoryId, position: { index: i + 1, total: data.items.length },
          onConfirm: async ({ categoryId }) => {
            try {
              if (it.needsAccount && acc && acc.get() === '') throw new RangeError('Elige la cuenta.');
              await afterConfirm(await svc.confirmReview(it, { categoryId, accountId: acc && acc.get() ? Number(acc.get()) : null, now: app.now() }));
            } catch (e) { failToast(e); }
          },
          onEdit: () => openMovementDetail(app, it.movement.id, { onChanged: load }),
          onDuplicate: () => duplicate(it),
          onCreateRule: async ({ categoryId }) => {
            try {
              if (!it.canRule) throw new RangeError('Este movimiento no tiene comercio; no se puede crear una regla.');
              const r = await svc.createRuleFromMovement(it.movement.id, { categoryId, now: app.now() });
              await svc.confirmReview(it, { categoryId, accountId: acc && acc.get() ? Number(acc.get()) : null, now: app.now() });
              toast(`Regla creada: ${r.rule.match.merchantEquals}${r.applied ? ` · aplicada a ${r.applied} más` : ''}`); advance(true);
            } catch (e) { failToast(e); }
          },
        });
        const acc = it.needsAccount ? selectField({ label: '¿De qué cuenta es?', options: [{ value: '', label: 'Elige una cuenta' }, ...data.accounts.map((a) => ({ value: a.id, label: a.name }))] }) : null;
        const actions = card.el.querySelector('.review-actions');
        if (acc) card.el.insertBefore(acc.el, actions);
        card.el.insertBefore(h('button', { class: 'btn btn--block', type: 'button', onclick: () => own(it) }, 'Es transferencia propia'), actions.nextSibling);
        return card.el;
      }

      function paint() {
        clear(host);
        host.appendChild(h('h1', { class: 't-title' }, 'Revisión'));
        if (!data.items.length) {
          host.appendChild(createEmptyState({ message: 'Todo al día. No hay nada por revisar.', actionLabel: 'Volver al inicio', onAction: () => app.go('#/inicio'), iconName: 'check' }));
          return;
        }
        const it = data.items[i];
        host.appendChild(it.isIncome ? incomeCard(it) : expenseCard(it));
        host.appendChild(h('div', { class: 'notice-row' },
          h('button', { class: 'btn btn--ghost', type: 'button', disabled: i === 0, onclick: () => { i -= 1; paint(); } }, icon('chevronLeft', { size: 'sm' }), 'Anterior'),
          h('button', { class: 'btn btn--ghost', type: 'button', disabled: i >= data.items.length - 1, onclick: () => { i += 1; paint(); } }, 'Siguiente', icon('chevronRight', { size: 'sm' }))));
      }
      load();
      return { el: host, destroy() { alive = false; } };
    },
  };
}
