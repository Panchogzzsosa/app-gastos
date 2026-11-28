import { h } from './dom.js';
import { icon } from './icons.js';
import { monthLabel, shiftMonth, compareMonth } from './format.js';
import { announce } from './a11y.js';

/**
 * Selector de mes. createMonthPicker({year, month(1-12), min?:{year,month}, max?:{year,month}, onChange?({year,month})})
 * -> {el, get(), set(year, month)}
 */
export function createMonthPicker({ year, month, min, max, onChange } = {}) {
  let cur = { year, month };
  const label = h('span', { class: 'month-picker-label', 'aria-live': 'polite' });
  const prev = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mes anterior' }, icon('chevronLeft'));
  const next = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Mes siguiente' }, icon('chevronRight'));
  const el = h('div', { class: 'month-picker', role: 'group', 'aria-label': 'Mes' }, prev, label, next);
  function paint() {
    label.textContent = monthLabel(cur.year, cur.month);
    prev.disabled = !!min && compareMonth(shiftMonth(cur.year, cur.month, -1), min) < 0;
    next.disabled = !!max && compareMonth(shiftMonth(cur.year, cur.month, 1), max) > 0;
  }
  function go(delta) {
    cur = shiftMonth(cur.year, cur.month, delta); paint();
    announce(monthLabel(cur.year, cur.month));
    if (onChange) onChange({ ...cur });
  }
  prev.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));
  paint();
  return { el, get: () => ({ ...cur }), set: (y, m) => { cur = { year: y, month: m }; paint(); } };
}
