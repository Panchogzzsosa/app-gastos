import { h } from './dom.js';
import { resolveRoute, transitionKind, buildTitle } from './route-logic.js';
import { announce } from './a11y.js';
import { prefersReducedMotion } from './motion.js';

export { parseHash, matchRoute, resolveRoute, transitionKind, buildTitle } from './route-logic.js';

/**
 * Router por hash con transiciones (solo transform/opacity), foco y título.
 * createRouter({outlet:Element, routes, notFound?:'/inicio', appName='Gastos', onChange?(ctx)})
 *   routes: { '/inicio': {title:'Inicio', tab:'inicio', render(ctx)->Node|{el,destroy?}|Promise<...>} , '/movimientos/:id': {...} }
 *   ctx: {path, params, query, segments, route}
 * -> {start(), navigate(hash), current(), destroy()}
 * Cada vista se monta en <section class="view" tabindex="-1" aria-labelledby=...>; tras entrar el foco va al
 * primer <h1> (o a la sección) y se anuncia el título. Una navegación nueva interrumpe la anterior.
 */
export function createRouter({ outlet, routes, notFound = '/inicio', appName = 'Gastos', onChange } = {}) {
  let active = null;          // {el, destroy, segments}
  let token = 0;
  let started = false;

  async function render(hash) {
    const my = ++token;
    let ctx = resolveRoute(routes, hash);
    if (!ctx) { if (location.hash !== '#' + notFound) { location.hash = notFound; } return; }
    const prev = active;
    const kind = transitionKind(prev && prev.segments, ctx.segments);
    // Cancela una vista que aún se está yendo
    outlet.querySelectorAll('.is-leaving').forEach((n) => n.remove());

    let made;
    try { made = await ctx.route.render(ctx); }
    catch (err) { made = { el: h('div', { class: 'band', role: 'alert' }, 'No se pudo abrir esta pantalla.') }; }
    if (my !== token) { const d = made && made.destroy; if (d) d(); return; }
    const node = made instanceof Node ? made : made.el;
    const destroy = made instanceof Node ? null : made.destroy || null;

    const section = h('section', { class: 'view', tabindex: '-1', 'data-view': ctx.pattern }, node);
    const heading = section.querySelector('h1');
    if (!heading) section.setAttribute('aria-label', ctx.route.title || appName);
    const animate = prev && kind !== 'none' && !prefersReducedMotion();

    if (prev) {
      if (animate) {
        prev.el.classList.add('is-leaving');
        if (kind === 'child-back') prev.el.classList.add('child-back');
        const dead = prev;
        setTimeout(() => { dead.el.remove(); if (dead.destroy) dead.destroy(); }, 220);
      } else { prev.el.remove(); if (prev.destroy) prev.destroy(); }
    }
    if (animate) {
      section.classList.add('is-entering');
      if (kind === 'child') section.classList.add('child');
      if (kind === 'child-back') section.classList.add('child-back');
    }
    outlet.appendChild(section);
    if (animate) requestAnimationFrame(() => requestAnimationFrame(() => section.classList.add('go')));

    active = { el: section, destroy, segments: ctx.segments, ctx };
    document.title = buildTitle(ctx.route.title, appName);
    window.scrollTo(0, 0);
    (heading || section).setAttribute('tabindex', '-1');
    (heading || section).focus({ preventScroll: true });
    announce(ctx.route.title || appName);
    if (onChange) onChange(ctx);
  }
  const onHash = () => render(location.hash);
  return {
    start() { if (started) return; started = true; window.addEventListener('hashchange', onHash); render(location.hash || '#' + notFound); },
    navigate(hash) { if (location.hash === hash) render(hash); else location.hash = hash; },
    current: () => (active ? active.ctx : null),
    destroy() { window.removeEventListener('hashchange', onHash); token++; if (active && active.destroy) active.destroy(); active = null; },
  };
}
