// Piezas de interfaz compartidas por las vistas de "Más inteligencia" (metas, deudas, patrimonio, reportes,
// proyección y asistente). Todo texto de datos entra por textContent (vía h()); nada de HTML ni estilos en línea.
import { h, nextId } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { formatMXN } from '../core/money.js';
import { localParts } from '../ledger/time.js';
import { announce } from '../ui/a11y.js';
import { MON } from '../app/lib.js';

export const fmtDate = (ts) => { const p = localParts(ts); return `${p.d} ${MON[p.m - 1]} ${p.y}`; };
export const fmtPct = (ratio) => (ratio == null || !Number.isFinite(ratio) ? '—' : `${Math.round(ratio * 100)} %`);
/** +$1,200.00 / −$300.00 (el signo se escribe: el color nunca es el único indicador). */
export const fmtDelta = (cents) => (cents === 0 ? formatMXN(0) : `${cents > 0 ? '+' : '−'}${formatMXN(Math.abs(cents))}`);
export function fmtMonths(n) {
  if (n == null) return '—';
  const y = Math.floor(n / 12), m = n % 12;
  const parts = [];
  if (y) parts.push(`${y} año${y === 1 ? '' : 's'}`);
  if (m || !y) parts.push(`${m} mes${m === 1 ? '' : 'es'}`);
  return parts.join(' y ');
}

export const backLink = (href, label) => h('a', { class: 'link-btn', href }, icon('chevronLeft', { size: 'sm' }), label);
export const pageHead = (title, sub) => h('header', { class: 'ins-head' }, h('h1', { class: 't-title' }, title), sub ? h('p', { class: 't-small' }, sub) : null);
export const section = (title, sub, ...kids) => h('section', { class: 'section' },
  h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, title), sub ? h('span', { class: 'sub' }, sub) : null), h('div', { class: 'ins-stack' }, ...kids));

/** Cifra con etiqueta: { label, value, hint?, tone?: 'ingreso'|'alerta'|'atencion' }. */
export const stat = ({ label, value, hint, tone }) => h('div', { class: ['ins-stat', tone && `ins-stat--${tone}`] },
  h('span', { class: 't-label' }, label), h('span', { class: 'ins-stat-value' }, value), hint ? h('span', { class: 't-small' }, hint) : null);
export const statRow = (...stats) => h('div', { class: 'ins-stats' }, ...stats);

/** Nota en línea (no modal). tone: 'info' | 'atencion'. */
export const note = (text, { tone = 'info', iconName = tone === 'atencion' ? 'alert' : 'spark' } = {}) =>
  h('p', { class: ['ins-note', tone === 'atencion' && 'ins-note--atencion'] }, icon(iconName, { size: 'sm' }), h('span', null, text));
/** Etiqueta que deja claro que algo es una proyección y no un movimiento real. */
export const projectionTag = (text = 'Proyección') => h('span', { class: 'tag ins-proj' }, icon('clock', { size: 'sm' }), text);

/** Tabla de datos visible (columnas numéricas alineadas a la derecha). rows: arreglo de arreglos de texto. */
export function dataTable({ caption, headers, rows, numericFrom = 1 }) {
  return h('div', { class: 'ins-table-wrap', role: 'region', 'aria-label': caption, tabindex: '0' },
    h('table', { class: 'ins-table' },
      h('caption', { class: 'sr-only' }, caption),
      h('thead', null, h('tr', null, headers.map((t, i) => h('th', { scope: 'col', class: i >= numericFrom ? 'num' : null }, t)))),
      h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', { class: 'num' }, c))))))));
}

/**
 * Pestañas accesibles (tablist): flechas, Inicio/Fin, foco itinerante y paneles asociados.
 * createTabs({label, tabs:[{id,label}], value, onChange(id)}) → {el, panel, get(), set(id)}; `panel` es el contenedor del contenido.
 */
export function createTabs({ label, tabs, value, onChange } = {}) {
  let cur = value ?? tabs[0].id;
  const base = nextId('tabs');
  const list = h('div', { class: 'ins-tabs', role: 'tablist', 'aria-label': label });
  const panel = h('div', { class: 'ins-panel', role: 'tabpanel', tabindex: '0', id: `${base}-panel` });
  const btns = new Map();
  function paint(focus) {
    for (const [id, b] of btns) {
      const on = id === cur;
      b.setAttribute('aria-selected', String(on));
      b.setAttribute('tabindex', on ? '0' : '-1');
      if (on) panel.setAttribute('aria-labelledby', b.id);
    }
    if (focus) btns.get(cur).focus();
  }
  function select(id, { focus = false, notify = true } = {}) {
    cur = id; paint(focus);
    if (notify && onChange) onChange(cur);
  }
  tabs.forEach((t, i) => {
    const b = h('button', {
      class: 'ins-tab', type: 'button', role: 'tab', id: `${base}-${t.id}`, 'aria-controls': `${base}-panel`,
      onclick: () => select(t.id),
      onkeydown: (e) => {
        const keys = { ArrowRight: 1, ArrowLeft: -1 };
        let next = null;
        if (e.key in keys) next = tabs[(i + keys[e.key] + tabs.length) % tabs.length].id;
        else if (e.key === 'Home') next = tabs[0].id;
        else if (e.key === 'End') next = tabs[tabs.length - 1].id;
        if (next) { e.preventDefault(); select(next, { focus: true }); }
      },
    }, t.label);
    btns.set(t.id, b); list.appendChild(b);
  });
  paint(false);
  return { el: h('div', { class: 'ins-tabset' }, list, panel), panel, get: () => cur, set: (id) => select(id, { notify: false }) };
}

/** Selector de año con flechas de 48 dp. createYearPicker({year,min,max,onChange}) → {el,get(),set(y)}. */
export function createYearPicker({ year, min, max, onChange } = {}) {
  let cur = year;
  const label = h('span', { class: 'month-picker-label', 'aria-live': 'polite' });
  const prev = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Año anterior', onclick: () => go(-1) }, icon('chevronLeft'));
  const next = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Año siguiente', onclick: () => go(1) }, icon('chevronRight'));
  const el = h('div', { class: 'month-picker', role: 'group', 'aria-label': 'Año' }, prev, label, next);
  function paint() {
    label.textContent = String(cur);
    prev.disabled = min != null && cur <= min;
    next.disabled = max != null && cur >= max;
  }
  function go(d) { cur += d; paint(); announce(`Año ${cur}`); if (onChange) onChange(cur); }
  paint();
  return { el, get: () => cur, set: (y) => { cur = y; paint(); } };
}

/** Lista de filas etiqueta/valor reutilizable (usa las clases de lista de la app). */
export const kvList = (rows) => h('ul', { class: 'mv-list' }, rows.map(([k, v, meta]) => h('li', { class: 'mv' },
  h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, k), meta ? h('span', { class: 'mv-meta' }, meta) : null),
  h('span', { class: 'mv-amt' }, v))));

/** Mensaje de error de un formulario de hoja (texto del RangeError del servicio). */
export const errText = (e, fallback) => (e && (e.name === 'RangeError' || e.name === 'Error') && e.message ? e.message : fallback);
