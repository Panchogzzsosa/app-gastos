// Piezas compartidas por las vistas de planeación. Todo texto entra por textContent (vía h()).
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { DOW, MON } from '../app/lib.js';
import { localParts } from '../ledger/time.js';

export const shortDate = (ts) => { const p = localParts(ts); return `${p.d} ${MON[p.m - 1]}`; };
export const weekdayDate = (ts) => { const p = localParts(ts); return `${DOW[p.dow]} ${p.d} ${MON[p.m - 1]}`; };
export const longDate = (ts) => { const p = localParts(ts); return `${p.d} ${MON[p.m - 1]} ${p.y}`; };

/** Días hasta una fecha, en lenguaje natural ("hoy", "mañana", "en 5 días", "hace 2 días"). */
export function relDays(n) {
  if (n === 0) return 'hoy';
  if (n === 1) return 'mañana';
  if (n === -1) return 'ayer';
  return n > 0 ? `en ${n} días` : `hace ${-n} días`;
}
export const plural = (n, one, many) => (n === 1 ? one : many);

/** Etiqueta con icono + texto (el estado nunca depende solo del color). */
export const tagEl = (iconName, text, cls = '') => h('span', { class: ['tag', cls] }, icon(iconName, { size: 'sm' }), text);

export function sectionHead(title, sub) {
  return h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, title), sub ? h('span', { class: 'sub' }, sub) : null);
}

/**
 * Fila de lista con la misma forma que las filas de movimientos.
 * listRow({name, meta:[texto], tags:[Node], amount?, amountTone?:'in', href?, onSelect?}) -> <li>
 * Con href es un enlace; con onSelect, un botón; sin ninguno, una fila informativa.
 */
export function listRow({ name, meta = [], tags = [], amount, amountTone, href, onSelect }) {
  const metaText = meta.filter(Boolean).join(' · ');
  const inner = [
    h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, name),
      h('span', { class: 'mv-meta' }, metaText ? h('span', null, metaText) : null, tags)),
    amount == null ? null : h('span', { class: ['mv-amt', amountTone === 'in' && 'mv-amt--in'] }, amount),
  ];
  let row;
  if (href) row = h('a', { class: 'mv pressable', href }, inner);
  else if (onSelect) row = h('button', { class: 'mv pressable', type: 'button', onclick: () => onSelect() }, inner);
  else row = h('div', { class: 'mv' }, inner);
  return h('li', null, row);
}

export const backLink = (href, label) => h('a', { class: 'link-btn', href }, icon('chevronLeft', { size: 'sm' }), label);
