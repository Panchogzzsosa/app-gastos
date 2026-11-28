import { h } from './dom.js';
import { announce } from './a11y.js';
import { prefersReducedMotion } from './motion.js';

let region = null;
function ensureRegion() {
  if (!region || !region.isConnected) {
    region = h('div', { class: 'toast-region', role: 'region', 'aria-label': 'Avisos' });
    document.body.appendChild(region);
  }
  return region;
}
/**
 * Toast inferior (encima de la nav). Con acción ("Deshacer") queda 5 s con barra de cuenta atrás (scaleX).
 * showToast({message, actionLabel?, onAction?, durationMs=5000, kind:'info'|'error'}) -> {dismiss()}
 */
export function showToast({ message, actionLabel, onAction, durationMs = 5000, kind = 'info' } = {}) {
  const r = ensureRegion();
  const bar = h('span', { class: 'toast-bar', 'aria-hidden': 'true' });
  bar.style.setProperty('--toast-d', `${durationMs}ms`);
  const el = h('div', { class: ['toast', kind === 'error' && 'toast--error'] }, h('span', { class: 'toast-msg' }, message), bar);
  let timer = 0, gone = false;
  function dismiss() {
    if (gone) return; gone = true; clearTimeout(timer);
    el.classList.remove('is-on');
    setTimeout(() => el.remove(), prefersReducedMotion() ? 0 : 220);
  }
  if (actionLabel) {
    el.insertBefore(h('button', { class: 'toast-act', type: 'button', onclick: () => { dismiss(); if (onAction) onAction(); } }, actionLabel), bar);
  }
  r.appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    el.classList.add('is-on');
    if (!prefersReducedMotion()) bar.classList.add('is-run');
  }));
  timer = setTimeout(dismiss, durationMs);
  announce(actionLabel ? `${message}. ${actionLabel} disponible.` : message, kind === 'error' ? 'assertive' : 'polite');
  try { if (kind !== 'error' && navigator.vibrate) navigator.vibrate(10); } catch { /* sin háptica */ }
  return { dismiss };
}
