import { h, clear } from './dom.js';
import { splitMXN, interpolateCents } from './format.js';
import { formatMXN } from '../core/money.js';
import { prefersReducedMotion, easeOutCubic } from './motion.js';

/**
 * Cifra grande animada.
 * createHeroAmount({cents|null, label?, durationMs=600}) -> {el, set(cents,{animate=true}), flashDelta(deltaCents), get(), setLabel(t)}
 * cents === null muestra "— —" (carga), nunca "$0".
 */
export function createHeroAmount({ cents = null, label = 'Te quedan', durationMs = 600 } = {}) {
  const amount = h('span', { class: 'hero-amount', 'aria-hidden': 'true' });
  const sr = h('span', { class: 'sr-only' });
  const delta = h('span', { class: 'hero-delta', 'aria-hidden': 'true' });
  const labelEl = h('span', { class: 't-label' }, label);
  const el = h('div', { class: 'hero' }, labelEl, amount, sr, delta);
  let current = null, raf = 0, deltaTimer = 0;

  function paint(value) {
    clear(amount);
    if (value === null) {
      amount.classList.add('hero-amount--pending');
      amount.appendChild(document.createTextNode('— —'));
      return;
    }
    amount.classList.remove('hero-amount--pending');
    const p = splitMXN(value);
    amount.appendChild(document.createTextNode(p.sign + p.int));
    if (p.dec) amount.appendChild(h('span', { class: 'dec' }, p.dec));
  }
  function set(next, { animate = true } = {}) {
    cancelAnimationFrame(raf);
    const from = current;
    current = next;
    sr.textContent = next === null ? 'Cargando' : formatMXN(next);
    if (next === null || from === null || !animate || prefersReducedMotion() || from === next) { paint(next); return; }
    const t0 = performance.now();
    const tick = (now) => {
      const t = (now - t0) / durationMs;
      if (t >= 1) { paint(next); return; }
      paint(interpolateCents(from, next, easeOutCubic(t)));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  /** Muestra "−$180.00" ~1 s bajo la cifra y se desvanece. */
  function flashDelta(deltaCents) {
    clearTimeout(deltaTimer);
    delta.textContent = `${deltaCents < 0 ? '−' : '+'}${formatMXN(Math.abs(deltaCents))}`;
    delta.classList.add('is-on');
    deltaTimer = setTimeout(() => delta.classList.remove('is-on'), 1000);
  }
  paint(cents);
  current = cents;
  sr.textContent = cents === null ? 'Cargando' : formatMXN(cents);
  return { el, set, flashDelta, get: () => current, setLabel: (t) => { labelEl.textContent = t; } };
}
