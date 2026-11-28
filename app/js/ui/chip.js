import { h, catClass } from './dom.js';
import { icon } from './icons.js';

/** createCategoryChip({label, colorIndex?, selected?, onToggle?(selected)}) -> button aria-pressed */
export function createCategoryChip({ label, colorIndex, selected = false, onToggle } = {}) {
  const btn = h('button', { class: ['chip', colorIndex ? catClass(colorIndex) : ''], type: 'button', 'aria-pressed': String(selected) },
    colorIndex ? h('span', { class: 'dot', 'aria-hidden': 'true' }) : null,
    label, icon('check', { size: 'sm' }));
  btn.lastChild.classList.add('check');
  btn.addEventListener('click', () => {
    const next = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(next));
    if (onToggle) onToggle(next);
  });
  return btn;
}
/**
 * Selección única (radiogroup) con scroll horizontal y snap. Las más usadas primero (orden de entrada).
 * createChipRow({items:[{id,label,colorIndex?}], selectedId?, onChange?(id), label, wrap?}) -> {el, select(id), value()}
 */
export function createChipRow({ items, selectedId = null, onChange, label = 'Categoría', wrap = false } = {}) {
  let value = selectedId;
  const el = h('div', { class: ['chip-row', wrap && 'chip-row--wrap'], role: 'radiogroup', 'aria-label': label });
  const btns = new Map();
  for (const it of items) {
    const b = h('button', { class: ['chip', it.colorIndex ? catClass(it.colorIndex) : ''], type: 'button', role: 'radio', 'aria-checked': String(it.id === value) },
      it.colorIndex ? h('span', { class: 'dot', 'aria-hidden': 'true' }) : null, it.label, icon('check', { size: 'sm' }));
    b.lastChild.classList.add('check');
    b.addEventListener('click', () => select(it.id, true));
    btns.set(it.id, b);
    el.appendChild(b);
  }
  function select(id, notify = false) {
    value = id;
    for (const [k, b] of btns) b.setAttribute('aria-checked', String(k === id));
    if (notify && onChange) onChange(id);
  }
  return { el, select, value: () => value };
}
