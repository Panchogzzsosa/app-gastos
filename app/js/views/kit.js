// Piezas de formulario y avisos compartidas por las vistas. Todo texto entra por textContent (vía h()).
import { h, nextId } from '../ui/dom.js';
import { showToast } from '../ui/toast.js';
import { openSheet } from '../ui/sheet.js';

export function textField({ label, value = '', placeholder = '', type = 'text', inputmode, maxlength, onInput } = {}) {
  const id = nextId('in');
  const input = h('input', { class: 'input', id, type, value, placeholder, inputmode, maxlength, autocomplete: 'off' });
  if (onInput) input.addEventListener('input', () => onInput(input.value));
  return { el: h('div', { class: 'field' }, h('label', { for: id }, label), input), input, get: () => input.value, set: (v) => { input.value = v; } };
}
/** options: [{value,label}] */
export function selectField({ label, options, value, onChange } = {}) {
  const id = nextId('sel');
  const sel = h('select', { class: 'input', id }, options.map((o) => h('option', { value: String(o.value) }, o.label)));
  if (value !== undefined && value !== null) sel.value = String(value);
  if (onChange) sel.addEventListener('change', () => onChange(sel.value));
  return { el: h('div', { class: 'field' }, h('label', { for: id }, label), sel), select: sel, get: () => sel.value, set: (v) => { sel.value = String(v); } };
}
/** Control segmentado (radiogroup). items: [{id,label}] */
export function segmented({ label, items, value, onChange } = {}) {
  let cur = value ?? items[0].id;
  const el = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
  const btns = new Map();
  const paint = () => { for (const [k, b] of btns) b.setAttribute('aria-checked', String(k === cur)); };
  for (const it of items) {
    const b = h('button', { type: 'button', role: 'radio', 'aria-checked': 'false', onclick: () => { cur = it.id; paint(); if (onChange) onChange(cur); } }, it.label);
    btns.set(it.id, b); el.appendChild(b);
  }
  paint();
  return { el, get: () => cur, set: (v) => { cur = v; paint(); } };
}
export const toast = (message, kind = 'info', extra = {}) => showToast({ message, kind, ...extra });
export const failToast = (e, fallback = 'No se pudo completar la acción.') => showToast({ message: e && e.name === 'RangeError' ? e.message : (e && e.message && e.name === 'Error' ? e.message : fallback), kind: 'error' });

/** Sheet de confirmación para acciones destructivas. confirm({title, message, confirmLabel, onConfirm}) */
export function confirmSheet({ title, message, confirmLabel = 'Eliminar', onConfirm }) {
  const s = openSheet({
    title, detent: 'partial',
    content: h('div', { class: 'stack' },
      h('p', null, message),
      h('div', { class: 'review-actions' },
        h('button', { class: 'btn btn--danger', type: 'button', onclick: async () => { s.close('confirm'); await onConfirm(); } }, confirmLabel),
        h('button', { class: 'btn', type: 'button', onclick: () => s.close('cancel') }, 'Cancelar'))),
  });
  return s;
}
/** Evita doble toque: deshabilita el botón mientras corre la acción. */
export function guarded(btn, fn) {
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try { await fn(); } finally { btn.disabled = false; }
  });
  return btn;
}
export function loadingBlock(label = 'Cargando') {
  return h('div', { class: 'skel', role: 'status', 'aria-busy': 'true', 'aria-label': label }, h('div', { class: 'skel-line' }), h('div', { class: 'skel-line skel-line--short' }));
}

import { clear } from '../ui/dom.js';
import { createErrorBand } from '../ui/states.js';

/**
 * Contenedor con estados carga/error: load() -> datos, build(datos) -> Node. Devuelve {el, reload()}.
 * El esqueleto aparece solo si tarda más de 300 ms.
 */
export function asyncView({ load, build, errorMessage = 'No se pudo cargar esta pantalla. Tus datos siguen guardados.', className = '' }) {
  const el = h('div', { class: className });
  let alive = true;
  async function reload() {
    const sk = loadingBlock();
    const timer = setTimeout(() => { if (alive) el.appendChild(sk); }, 300);
    try {
      const data = await load();
      clearTimeout(timer);
      if (!alive) return;
      clear(el);
      el.appendChild(build(data, reload));
    } catch (e) {
      clearTimeout(timer);
      if (!alive) return;
      clear(el);
      el.appendChild(createErrorBand({ message: errorMessage, actionLabel: 'Reintentar', onAction: reload }));
    }
  }
  reload();
  return { el, reload, destroy: () => { alive = false; } };
}
