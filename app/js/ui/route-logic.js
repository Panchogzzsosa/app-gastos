// Lógica pura del router por hash (sin DOM).

/** "#/movimientos/12?q=oxxo" -> {path:'/movimientos/12', segments:['movimientos','12'], query:{q:'oxxo'}} */
export function parseHash(hash) {
  let raw = String(hash || '').replace(/^#/, '');
  if (!raw.startsWith('/')) raw = '/' + raw;
  const qi = raw.indexOf('?');
  const pathPart = qi < 0 ? raw : raw.slice(0, qi);
  const queryPart = qi < 0 ? '' : raw.slice(qi + 1);
  const segments = pathPart.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  const query = {};
  for (const pair of queryPart.split('&')) {
    if (!pair) continue;
    const [k, v = ''] = pair.split('=');
    try { query[decodeURIComponent(k)] = decodeURIComponent(v); } catch { query[k] = v; }
  }
  return { path: '/' + segments.join('/'), segments, query };
}
/** Compara un patrón '/movimientos/:id' con segmentos. Devuelve params o null. */
export function matchRoute(pattern, segments) {
  const p = pattern.split('/').filter(Boolean);
  if (p.length !== segments.length) return null;
  const params = {};
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) params[p[i].slice(1)] = segments[i];
    else if (p[i] !== segments[i]) return null;
  }
  return params;
}
/** Busca la primera ruta que coincide: routes = {'/inicio': {...}, '/movimientos/:id': {...}} */
export function resolveRoute(routes, hash) {
  const parsed = parseHash(hash);
  for (const pattern of Object.keys(routes)) {
    const params = matchRoute(pattern, parsed.segments);
    if (params) return { pattern, params, route: routes[pattern], ...parsed };
  }
  return null;
}
/**
 * Tipo de transición: 'fade' (entre pestañas del mismo nivel), 'child' (hacia un hijo), 'child-back' (de hijo al padre).
 * Pestañas: primeros segmentos de nivel 1 conocidos ['inicio','movimientos', ...].
 */
export function transitionKind(fromSegments, toSegments) {
  if (!fromSegments) return 'none';
  const a = fromSegments.length, b = toSegments.length;
  if (b > a && fromSegments[0] === toSegments[0]) return 'child';
  if (b < a && fromSegments[0] === toSegments[0]) return 'child-back';
  if (b > 1 && a <= 1) return 'child';
  if (a > 1 && b <= 1) return 'child-back';
  return 'fade';
}
export function buildTitle(viewTitle, appName = 'Gastos') {
  return viewTitle ? `${viewTitle} · ${appName}` : appName;
}
