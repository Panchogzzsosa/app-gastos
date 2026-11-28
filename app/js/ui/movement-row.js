import { h, catClass } from './dom.js';
import { icon } from './icons.js';
import { signedMXN } from './format.js';

export const MOVEMENT_STATUS = ['normal', 'pendiente', 'sin_categoria', 'dudoso'];

/**
 * Fila de movimiento (60px, sin avatar, estado con texto + icono + marca, nunca solo color).
 * createMovementRow({id, merchant, category?:{name,colorIndex}, account?, time?, amountCents, type:'gasto'|'ingreso',
 *   status:'normal'|'pendiente'|'sin_categoria'|'dudoso', onSelect?(id)})
 */
export function createMovementRow(m) {
  const status = MOVEMENT_STATUS.includes(m.status) ? m.status : 'normal';
  const type = m.type === 'ingreso' ? 'ingreso' : 'gasto';
  const hollow = status === 'sin_categoria' || !m.category;
  const dot = h('span', { class: ['mv-dot', hollow ? 'mv-dot--hollow' : catClass(m.category?.colorIndex)], 'aria-hidden': 'true' });
  const meta = h('span', { class: 'mv-meta' });
  if (status === 'sin_categoria') meta.appendChild(h('span', { class: 'tag' }, icon('tag', { size: 'sm' }), 'Sin categoría'));
  else if (m.category) meta.appendChild(h('span', null, m.category.name));
  if (m.account) meta.appendChild(h('span', null, `· ${m.account}`));
  if (m.time) meta.appendChild(h('span', null, `· ${m.time}`));
  if (status === 'dudoso') meta.appendChild(h('span', { class: 'tag' }, icon('alert', { size: 'sm' }), 'Revisar'));
  if (status === 'pendiente') meta.appendChild(h('span', { class: 'tag tag--info' }, icon('clock', { size: 'sm' }), 'Pendiente'));
  const amount = h('span', { class: ['mv-amt', type === 'ingreso' && 'mv-amt--in'] }, signedMXN(m.amountCents, type));
  const inner = [dot, h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, m.merchant), meta), amount];
  const cls = ['mv', status === 'dudoso' && 'mv--dudoso'];
  if (m.onSelect) {
    return h('button', { class: [...cls, 'pressable'], type: 'button', 'data-id': m.id, onclick: () => m.onSelect(m.id) }, inner);
  }
  return h('div', { class: cls, 'data-id': m.id }, inner);
}
/**
 * Grupo por día con cabecera y subtotal. createDayGroup({label, subtotalCents?, rows:[movement]})
 * Sin vidrio ni blur: listas largas son opacas; content-visibility:auto en el grupo.
 */
export function createDayGroup({ label, subtotalCents, rows }) {
  const head = h('div', { class: 'day-head' }, h('h3', null, label),
    subtotalCents === undefined ? null : h('span', { class: 'sub' }, signedMXN(subtotalCents)));
  const list = h('div', { class: 'mv-list' }, rows.map(createMovementRow));
  return h('section', { class: 'day-group', 'aria-label': label }, head, list);
}
