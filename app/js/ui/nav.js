import { h } from './dom.js';
import { icon } from './icons.js';

export const NAV_ITEMS = [
  { id: 'inicio', label: 'Inicio', icon: 'home', href: '#/inicio' },
  { id: 'movimientos', label: 'Movimientos', icon: 'list', href: '#/movimientos' },
  { id: 'capturar', label: 'Capturar', icon: 'plus', plus: true },
  { id: 'presupuestos', label: 'Presupuestos', icon: 'target', href: '#/presupuestos' },
  { id: 'mas', label: 'Más', icon: 'more', more: true },
];
/**
 * Navegación inferior flotante con vidrio. Inicio/Movimientos/Presupuestos son enlaces de hash;
 * "+" y "Más" son botones que llaman a onCapture / onMore (abren sheets).
 * createBottomNav({active, onCapture, onMore, moreBadge?}) -> {el, setActive(id), setCaptureOpen(bool), setMoreBadge(bool)}
 */
export function createBottomNav({ active = 'inicio', onCapture, onMore, moreBadge = false } = {}) {
  const nodes = new Map();
  const el = h('nav', { class: 'nav glass', 'aria-label': 'Principal' });
  let plusBtn = null, moreBtn = null, badge = null;
  for (const it of NAV_ITEMS) {
    let node;
    if (it.plus) {
      node = plusBtn = h('button', { class: 'nav-plus', type: 'button', 'aria-label': 'Capturar movimiento', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => onCapture && onCapture() }, icon('plus'));
    } else if (it.more) {
      badge = h('span', { class: 'nav-badge', hidden: !moreBadge, 'aria-hidden': 'true' });
      node = moreBtn = h('button', { class: 'nav-item', type: 'button', 'aria-haspopup': 'dialog', onclick: () => onMore && onMore() },
        icon(it.icon), h('span', null, it.label), badge, h('span', { class: 'sr-only', 'data-badge-text': '' }, moreBadge ? ' (hay fallas de captura)' : ''));
    } else {
      node = h('a', { class: 'nav-item', href: it.href, 'data-nav': it.id }, icon(it.icon), h('span', null, it.label));
    }
    nodes.set(it.id, node);
    el.appendChild(node);
  }
  function setActive(id) {
    for (const [k, n] of nodes) {
      if (n.tagName === 'A') { if (k === id) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current'); }
    }
  }
  function setMoreBadge(on) {
    badge.hidden = !on;
    moreBtn.querySelector('[data-badge-text]').textContent = on ? ' (hay fallas de captura)' : '';
  }
  setActive(active);
  return { el, setActive, setCaptureOpen: (on) => plusBtn.setAttribute('aria-expanded', String(!!on)), setMoreBadge };
}
