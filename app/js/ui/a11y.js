// Utilidades de accesibilidad: anuncios aria-live y trampa de foco.
export const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Índice siguiente al tabular dentro de una trampa (envuelve en los extremos). */
export function nextFocusIndex(length, current, backwards) {
  if (!(length > 0)) return -1;
  if (current < 0 || current >= length) return backwards ? length - 1 : 0;
  if (backwards) return current === 0 ? length - 1 : current - 1;
  return current === length - 1 ? 0 : current + 1;
}

let live = null;
function region(politeness) {
  if (typeof document === 'undefined') return null;
  live = live || {};
  if (!live[politeness]) {
    const el = document.createElement('div');
    el.className = 'sr-only';
    el.setAttribute('aria-live', politeness);
    el.setAttribute('aria-atomic', 'true');
    if (politeness === 'assertive') el.setAttribute('role', 'alert'); else el.setAttribute('role', 'status');
    document.body.appendChild(el);
    live[politeness] = el;
  }
  return live[politeness];
}
/** Anuncia un mensaje a lectores de pantalla. politeness: 'polite' | 'assertive'. */
export function announce(message, politeness = 'polite') {
  const el = region(politeness === 'assertive' ? 'assertive' : 'polite');
  if (!el) return;
  el.textContent = '';
  setTimeout(() => { el.textContent = String(message); }, 30);   // re-anuncia aunque el texto sea igual
}
function focusables(container) {
  return Array.from(container.querySelectorAll(FOCUSABLE)).filter((n) => !n.hidden && n.getClientRects().length > 0);
}
/** Atrapa el foco dentro de `container`. Devuelve release() que lo restituye al elemento previo. */
export function trapFocus(container, { initialFocus } = {}) {
  const previous = document.activeElement;
  function onKey(e) {
    if (e.key !== 'Tab') return;
    const list = focusables(container);
    if (!list.length) { e.preventDefault(); container.focus(); return; }
    const idx = list.indexOf(document.activeElement);
    const next = nextFocusIndex(list.length, idx, e.shiftKey);
    const wraps = e.shiftKey ? idx <= 0 : idx === list.length - 1;
    if (idx < 0 || wraps) { e.preventDefault(); list[next].focus(); }
  }
  container.addEventListener('keydown', onKey);
  const target = initialFocus || focusables(container)[0] || container;
  if (!container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
  return function release() {
    container.removeEventListener('keydown', onKey);
    if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus({ preventScroll: true });
  };
}
