import { h, nextId } from './dom.js';
import { icon } from './icons.js';
import { trapFocus, announce } from './a11y.js';
import { prefersReducedMotion } from './motion.js';

/** Decide si un arrastre cierra: pasó el 30% de la altura o la velocidad es alta hacia abajo. */
export function shouldDismissDrag(dy, height, velocity = 0) {
  if (!(height > 0)) return false;
  return dy > height * 0.3 || (dy > 24 && velocity > 0.6);
}
let openCount = 0;

/**
 * Bottom sheet modal. Entra/sale con transform + opacity (scrim). Cierre: asa (arrastre), botón, scrim, Escape y botón Atrás.
 * openSheet({title, content:Node, detent:'partial'|'half'|'full', onClose?, label?}) -> {el, close(reason?), closed:Promise}
 * Un solo nivel apilado: abrir otra sheet cierra la anterior.
 */
let current = null;
export function openSheet({ title, content, detent = 'half', onClose, closeLabel = 'Cerrar' } = {}) {
  if (current) current.close('replaced');
  const titleId = nextId('sheet-title');
  const scrim = h('div', { class: 'scrim', 'aria-hidden': 'true' });
  const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': closeLabel }, icon('close'));
  const grab = h('div', { class: 'sheet-grab', 'aria-hidden': 'true' });
  const body = h('div', { class: 'sheet-body' }, content);
  const sheet = h('div', { class: `sheet glass glass--sheet sheet--${detent}`, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    grab, h('div', { class: 'sheet-head' }, h('h2', { id: titleId }, title), closeBtn), body);

  // Fondo inerte (solo hermanos directos de <body> que no son la sheet ni regiones de aviso)
  const inerted = [];
  for (const n of Array.from(document.body.children)) {
    if (n === sheet || n === scrim || n.classList.contains('toast-region') || n.hasAttribute('aria-live') || n.tagName === 'SCRIPT') continue;
    if (!n.hasAttribute('inert')) { n.setAttribute('inert', ''); inerted.push(n); }
  }
  document.body.append(scrim, sheet);
  document.documentElement.classList.add('sheet-open');
  openCount += 1;

  let resolveClosed; const closed = new Promise((r) => { resolveClosed = r; });
  let done = false, pushed = false, release = null;

  function vv() {
    const v = window.visualViewport;
    if (v) sheet.style.setProperty('--vv-h', `${Math.round(v.height)}px`);
  }
  vv();
  if (window.visualViewport) window.visualViewport.addEventListener('resize', vv);

  // Botón físico Atrás: un estado de historial con la misma URL (no dispara hashchange).
  try { history.pushState({ sheet: titleId }, '', location.href); pushed = true; } catch { /* sin historial */ }
  function onPop() { if (!done) { pushed = false; finish('back'); } }
  window.addEventListener('popstate', onPop);

  function finish(reason) {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', onPop);
    if (window.visualViewport) window.visualViewport.removeEventListener('resize', vv);
    document.removeEventListener('keydown', onKey);
    sheet.classList.add('is-closing');
    sheet.classList.remove('is-open', 'is-dragging');
    sheet.style.removeProperty('transform');
    scrim.classList.remove('is-open');
    const teardown = () => {
      sheet.remove(); scrim.remove();
      for (const n of inerted) n.removeAttribute('inert');
      openCount = Math.max(0, openCount - 1);
      if (!openCount) document.documentElement.classList.remove('sheet-open');
      if (release) release();
      if (current && current.el === sheet) current = null;
      if (onClose) onClose(reason);
      resolveClosed(reason);
    };
    if (prefersReducedMotion()) teardown();
    else { let fired = false; const once = () => { if (!fired) { fired = true; teardown(); } }; sheet.addEventListener('transitionend', once, { once: true }); setTimeout(once, 260); }
  }
  function close(reason = 'close') {
    if (done) return;
    if (pushed && reason !== 'back') { pushed = false; window.removeEventListener('popstate', onPop); try { history.back(); } catch { /* nada */ } }
    finish(reason);
  }
  function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close('escape'); } }
  document.addEventListener('keydown', onKey);
  closeBtn.addEventListener('click', () => close('button'));
  scrim.addEventListener('click', () => close('scrim'));

  // Arrastre del asa: solo transform; se interrumpe/vuelve si no pasa del umbral.
  let startY = 0, startT = 0, dragging = false;
  grab.addEventListener('pointerdown', (e) => { dragging = true; startY = e.clientY; startT = e.timeStamp; grab.setPointerCapture(e.pointerId); sheet.classList.add('is-dragging'); });
  grab.addEventListener('pointermove', (e) => { if (!dragging) return; const dy = Math.max(0, e.clientY - startY); sheet.style.transform = `translateY(${dy}px)`; });
  const endDrag = (e) => {
    if (!dragging) return; dragging = false;
    sheet.classList.remove('is-dragging');
    const dy = Math.max(0, e.clientY - startY);
    const v = dy / Math.max(1, e.timeStamp - startT);
    if (shouldDismissDrag(dy, sheet.getBoundingClientRect().height, v)) close('drag');
    else sheet.style.removeProperty('transform');
  };
  grab.addEventListener('pointerup', endDrag);
  grab.addEventListener('pointercancel', endDrag);

  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (done) return;
    scrim.classList.add('is-open'); sheet.classList.add('is-open');
    release = trapFocus(sheet, { initialFocus: closeBtn });
    announce(title);
  }));
  current = { el: sheet, close };
  return { el: sheet, body, close, closed };
}
