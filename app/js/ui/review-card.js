import { h } from './dom.js';
import { icon } from './icons.js';
import { createChipRow } from './chip.js';
import { formatMXN } from '../core/money.js';

/**
 * Tarjeta "revisar movimiento dudoso" (contenido de la hoja C del informe 03).
 * createReviewCard({merchant, amountCents, meta, reason, categories:[{id,label,colorIndex}], suggestedId,
 *   position?:{index,total}, onConfirm({categoryId}), onEdit(), onDuplicate(), onCreateRule({categoryId})})
 * La sugerencia se rotula "Sugerida"; nada se aplica sin la acción explícita del usuario.
 */
export function createReviewCard(o) {
  const chips = createChipRow({ items: o.categories || [], selectedId: o.suggestedId ?? null, label: 'Categoría sugerida y alternativas' });
  const sel = () => ({ categoryId: chips.value() });
  const btn = (cls, ic, text, fn) => h('button', { class: ['btn', cls], type: 'button', onclick: () => fn && fn(sel()) }, ic ? icon(ic, { size: 'sm' }) : null, text);
  const label = h('p', { class: 'field-label' }, 'Categoría ', h('span', { class: 'tag tag--info' }, '(Sugerida)'));
  const el = h('article', { class: 'review', 'aria-label': 'Movimiento por revisar' },
    o.position ? h('p', { class: 't-small' }, `${o.position.index} de ${o.position.total}`) : null,
    h('div', { class: 'review-reason' }, icon('alert'), h('p', null, o.reason)),
    h('div', null, h('p', { class: 'review-merchant' }, o.merchant),
      h('p', { class: 'review-amount' }, `−${formatMXN(Math.abs(o.amountCents))}`),
      h('p', { class: 't-small' }, o.meta || '')),
    h('div', null, label, chips.el),
    h('div', { class: 'review-actions' },
      btn('btn--primary', 'check', 'Confirmar', o.onConfirm),
      btn('', 'edit', 'Editar', o.onEdit),
      btn('', 'copy', 'Es duplicado', o.onDuplicate),
      btn('btn--block', 'rule', 'Crear regla', o.onCreateRule)));
  return { el, chips };
}
