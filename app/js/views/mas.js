// Hoja "Más": solo destinos que existen. Lo que aún no está construido se omite.
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheet.js';
import { planMoreEntries } from './plan-routes.js';
import { insightsMoreEntries } from './insights-routes.js';

export const MAS_ITEMS = [
  { id: 'revision', label: 'Revisión', hint: 'Movimientos dudosos y sin categoría', href: '#/revision', icon: 'alert' },
  { id: 'cuentas', label: 'Cuentas y tarjetas', hint: 'Saldos, alias y conciliación', href: '#/cuentas', icon: 'list' },
  { id: 'captura', label: 'Salud de captura', hint: 'Permiso, último aviso y pasos de HyperOS', href: '#/ajustes/captura', icon: 'clock' },
  { id: 'reglas', label: 'Reglas', hint: 'Clasificación automática', href: '#/ajustes/reglas', icon: 'rule' },
  { id: 'ajustes', label: 'Ajustes', hint: 'Presupuesto, apariencia y respaldo', href: '#/ajustes', icon: 'settings' },
];

/** Destinos del menú: los de siempre y, con base de datos real, planeación y analítica. */
export function masItems(app) {
  if (!app.plan) return MAS_ITEMS;
  const extra = [...planMoreEntries, ...insightsMoreEntries].map((it) => ({ ...it, id: it.id || it.href.slice(2) }));
  const [head, ...tail] = [MAS_ITEMS.slice(0, 2), MAS_ITEMS.slice(2)];
  return [...head, ...extra, ...tail];
}

export async function openMore(app) {
  let reviewCount = 0;
  try { reviewCount = await app.services.countReview(); } catch { /* sin contador */ }
  const s = openSheet({
    title: 'Más', detent: 'full',
    content: h('ul', { class: 'mv-list' }, masItems(app).map((it) => h('li', null,
      h('a', { class: 'mv pressable', href: it.href, onclick: () => s.close('nav') }, icon(it.icon),
        h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, it.id === 'revision' && reviewCount ? `${it.label} (${reviewCount})` : it.label), h('span', { class: 'mv-meta' }, it.hint)),
        icon('chevronRight'))))),
  });
  return s;
}
