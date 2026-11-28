// Preferencias de movimiento/vidrio/tema. Sin dependencias de datos.
const root = () => (typeof document !== 'undefined' ? document.documentElement : null);

export function prefersReducedMotion() {
  const r = root();
  if (r && r.hasAttribute('data-reduce-motion')) return true;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
export function setReduceMotion(on) {
  const r = root(); if (!r) return;
  if (on) r.setAttribute('data-reduce-motion', ''); else r.removeAttribute('data-reduce-motion');
}
export function setNoGlass(on) { const r = root(); if (r) r.classList.toggle('no-glass', !!on); }
export function setTheme(name) {
  const r = root(); if (!r) return;
  if (name === 'light') r.setAttribute('data-theme', 'light'); else r.removeAttribute('data-theme');
}
export function setFontScale(scale) {
  const r = root(); if (!r) return;
  if (scale === 1.3 || scale === 2) r.setAttribute('data-font-scale', String(scale)); else r.removeAttribute('data-font-scale');
}
/** applyPrefs({reduceMotion, noGlass, theme, fontScale}) -> aplica solo las claves presentes */
export function applyPrefs(p = {}) {
  if ('reduceMotion' in p) setReduceMotion(p.reduceMotion);
  if ('noGlass' in p) setNoGlass(p.noGlass);
  if ('theme' in p) setTheme(p.theme);
  if ('fontScale' in p) setFontScale(p.fontScale);
}
/** Dos fotogramas: asegura que el estado inicial se pinte antes de disparar la transición. */
export function nextFrames(fn) {
  if (typeof requestAnimationFrame !== 'function') { fn(); return; }
  requestAnimationFrame(() => requestAnimationFrame(fn));
}
// Gráficos: solo se animan la primera vez que aparecen en la sesión (o si cambia el dato).
const seen = new Map();
export function shouldAnimateOnce(key, signature = '') {
  if (prefersReducedMotion()) { seen.set(key, signature); return false; }
  const prev = seen.get(key);
  seen.set(key, signature);
  return prev === undefined || prev !== signature;
}
export function _resetSeen() { seen.clear(); }
export const easeOutCubic = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
