import { h } from './dom.js';
import { icon } from './icons.js';

/** Vacío: una frase y una acción, sin ilustraciones. createEmptyState({message, actionLabel?, onAction?, iconName='inbox'}) */
export function createEmptyState({ message, actionLabel, onAction, iconName = 'inbox' } = {}) {
  return h('div', { class: 'empty' }, icon(iconName), h('p', null, message),
    actionLabel ? h('button', { class: 'btn', type: 'button', onclick: () => onAction && onAction() }, actionLabel) : null);
}
/**
 * Carga: esqueleto con las dimensiones del contenido (pulso de opacidad, sin shimmer).
 * createSkeleton({kind:'rows'|'hero'|'lines', count=3, label='Cargando'}) -> aria-busy
 * Regla de uso: si la carga tarda <300 ms no lo muestres (ver showAfter).
 */
export function createSkeleton({ kind = 'rows', count = 3, label = 'Cargando' } = {}) {
  const el = h('div', { class: 'skel', role: 'status', 'aria-busy': 'true', 'aria-label': label });
  if (kind === 'hero') {
    el.append(h('div', { class: 'skel-line skel-line--hero' }), h('div', { class: 'skel-line skel-line--short' }));
  } else if (kind === 'lines') {
    for (let i = 0; i < count; i++) el.appendChild(h('div', { class: i === count - 1 ? 'skel-line skel-line--short' : 'skel-line' }));
  } else {
    for (let i = 0; i < count; i++) el.appendChild(h('div', { class: 'skel-row' }, h('div', { class: 'skel-line' }), h('div', { class: 'skel-line skel-line--short' })));
  }
  return el;
}
/** Muestra `node` en `host` solo si pasan `delayMs` (300 por defecto). Devuelve cancel(). */
export function showAfter(host, node, delayMs = 300) {
  const t = setTimeout(() => host.appendChild(node), delayMs);
  return () => { clearTimeout(t); node.remove(); };
}
/** Banda de error en línea (no modal). createErrorBand({message, actionLabel?, onAction?, tone:'alerta'|'atencion'}) */
export function createErrorBand({ message, actionLabel = 'Reintentar', onAction, tone = 'alerta' } = {}) {
  return h('div', { class: ['band', tone === 'atencion' && 'band--atencion'], role: 'alert' },
    icon('alert'), h('p', { class: 'band-msg' }, message),
    onAction ? h('button', { class: 'link-btn', type: 'button', onclick: onAction }, actionLabel) : null);
}
