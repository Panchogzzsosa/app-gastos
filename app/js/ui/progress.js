import { h } from './dom.js';
import { nextFrames, prefersReducedMotion } from './motion.js';

export const clamp01 = (n) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** Tono por ritmo: alerta si excede el presupuesto, atención si gasta más que el plan, neutro si no. */
export function progressTone(spentRatio, paceRatio) {
  if (spentRatio > 1) return 'alerta';
  if (Number.isFinite(paceRatio) && spentRatio > paceRatio + 1e-9) return 'atencion';
  return 'neutro';
}
/**
 * Barra de avance con marcador opcional ("hoy"). Anima con scaleX, nunca width.
 * createProgressBar({value:0..1+, marker?:0..1, label, valueText?}) -> {el, set(value, marker?)}
 */
export function createProgressBar({ value = 0, marker, label = 'Avance del mes', valueText, animate = true } = {}) {
  const fill = h('div', { class: 'progress-fill' });
  const track = h('div', { class: 'progress-track' }, fill);
  const mk = h('div', { class: 'progress-marker', 'aria-hidden': 'true', hidden: marker === undefined });
  const el = h('div', { class: 'progress', role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100 }, track, mk);
  function set(v, m) {
    const r = clamp01(v);
    const apply = () => { fill.style.transform = `scaleX(${r})`; };
    if (m !== undefined) { mk.hidden = false; mk.style.left = `${clamp01(m) * 100}%`; }
    el.setAttribute('aria-valuenow', String(Math.round(r * 100)));
    el.setAttribute('aria-valuetext', valueText || `${Math.round(r * 100)}%`);
    el.classList.toggle('progress--alerta', v > 1);
    el.classList.toggle('progress--atencion', v <= 1 && m !== undefined && v > m + 1e-9);
    if (animate && !prefersReducedMotion()) nextFrames(apply); else apply();
  }
  set(value, marker);
  return { el, set };
}
