import { h, nextId } from './dom.js';

/** createSwitch({label, hint?, checked?, onChange?(bool)}) -> {el, input, get(), set(bool)}; checkbox role=switch nativo. */
export function createSwitch({ label, hint, checked = false, onChange } = {}) {
  const id = nextId('sw');
  const input = h('input', { class: 'switch', type: 'checkbox', role: 'switch', id });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange && onChange(input.checked));
  const el = h('label', { class: 'switch-row', for: id }, h('span', { class: 'switch-text' }, label, hint ? h('small', null, hint) : null), input);
  return { el, input, get: () => input.checked, set: (v) => { input.checked = !!v; } };
}
