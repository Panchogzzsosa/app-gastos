// Arranque: puente → migraciones → preferencias → avisos pendientes → router y navegación.
import { db, DbError } from '../db/bridge.js';
import { migrate } from '../db/migrate.js';
import { h, clear } from '../ui/dom.js';
import { createRouter } from '../ui/router.js';
import { createBottomNav } from '../ui/nav.js';
import { applyPrefs } from '../ui/motion.js';
import { createErrorBand, createEmptyState } from '../ui/states.js';
import { showToast } from '../ui/toast.js';
import { createServices } from './services.js';
import { createPlanService } from './plan-service.js';
import { createInsightsService } from './insights-service.js';
import { buildRoutes } from './routes.js';
import { openMovementDetail } from '../views/detalle.js';
import { openCapture } from '../views/captura.js';
import { openMore } from '../views/mas.js';
import { openAssistant } from '../views/asistente.js';

const fatal = (host, message, detail) => {
  clear(host);
  host.append(h('h1', { class: 't-title' }, 'Gastos'), createErrorBand({ message, actionLabel: 'Reintentar', onAction: () => location.reload() }), detail ? h('p', { class: 't-small' }, detail) : null);
};

/** Banda global de errores: sin exponer datos ni trazas. */
export function installGlobalErrors(doc = document) {
  let band = null;
  const show = () => {
    if (band && band.isConnected) return;
    band = createErrorBand({ message: 'Algo falló en la app. Tus datos siguen guardados.', actionLabel: 'Cerrar', onAction: () => band.remove() });
    band.classList.add('global-error');
    doc.body.prepend(band);
  };
  window.addEventListener('error', show);
  window.addEventListener('unhandledrejection', show);
  return show;
}

export async function start({ win = window, doc = document } = {}) {
  const host = doc.getElementById('app');
  installGlobalErrors(doc);
  const demo = new URLSearchParams(win.location.search).get('demo') === '1';
  const native = win.GastosDB || null;
  let services;
  if (native) {
    try { await migrate(db); } catch (e) {
      return fatal(host, e instanceof DbError || e?.name === 'MigrationError' ? e.message : 'No se pudo abrir la base de datos.');
    }
    services = createServices(db, { native });
  } else if (demo) {
    const { createDemoServices } = await import('./demo.js');
    services = createDemoServices();
    doc.body.prepend(h('div', { class: 'sg-demo-banner', role: 'note' }, 'Modo demostración: todos los datos son ficticios y no se guardan.'));
  } else {
    clear(host);
    host.append(h('h1', { class: 't-title' }, 'Gastos'), createEmptyState({ message: 'No encuentro la base de datos del teléfono. Abre esta app desde el APK instalado.', iconName: 'alert' }));
    return null;
  }
  try { applyPrefs(await services.getPrefs()); } catch { /* preferencias por omisión */ }

  const app = {
    services, native,
    plan: null, insights: null,
    now: () => Date.now(),
    go: (hash) => router.navigate(hash),
    refresh: async () => { if (router.current()) await router.navigate(win.location.hash || '#/inicio'); await app.refreshBadges(); },
    refreshBadges: async () => { try { const s = services.health(); nav.setMoreBadge(Boolean(s && (!s.enabledInSettings))); } catch { /* sin insignia */ } },
    openDetail: (id, o) => openMovementDetail(app, id, o),
    openCapture: (o) => { nav.setCaptureOpen(true); return openCapture(app, o); },
    openMore: () => openMore(app),
    openAssistant: () => (app.insights ? app.go('#/asistente') : openAssistant(app)),
    nav: null,
    afterOnboarding: async () => { nav.el.hidden = false; win.location.hash = '#/inicio'; processAndRefresh(); },
  };
  const nav = createBottomNav({ active: 'inicio', onCapture: () => app.openCapture(), onMore: () => app.openMore() });
  app.nav = nav;
  if (native) {
    app.plan = createPlanService(db, { clock: app.now });
    app.insights = createInsightsService(db, { clock: app.now });
  }
  doc.body.appendChild(nav.el);
  const router = createRouter({
    outlet: host, routes: buildRoutes(app), notFound: '/inicio', appName: 'Gastos',
    onChange: (ctx) => { const welcome = ctx.pattern === '/bienvenida'; nav.el.hidden = welcome; nav.setActive(ctx.route.tab); },
  });

  // Avisos pendientes: al abrir y al volver a primer plano, con indicador discreto y tolerancia a errores.
  const indicator = h('p', { class: 'tag tag--info', role: 'status', hidden: true }, 'Procesando avisos…');
  host.parentElement.prepend(indicator);
  let busy = false;
  async function processAndRefresh() {
    if (busy) return;
    busy = true; indicator.hidden = false;
    try {
      const r = await services.processNow();
      if (r.error) showToast({ message: 'No se pudieron procesar algunos avisos. Reintenta desde Salud de captura.', kind: 'error' });
      else if (r.parsed) {
        if (doc.documentElement.classList.contains('sheet-open')) showToast({ message: `${r.parsed} movimiento${r.parsed === 1 ? '' : 's'} nuevo${r.parsed === 1 ? '' : 's'}`, actionLabel: 'Ver', onAction: () => app.refresh() });
        else { await app.refresh(); showToast({ message: `${r.parsed} movimiento${r.parsed === 1 ? '' : 's'} nuevo${r.parsed === 1 ? '' : 's'}` }); }
      }
    } catch { /* tolerante */ } finally { busy = false; indicator.hidden = true; }
  }
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') processAndRefresh(); });

  let first = true;
  try { first = await services.needsOnboarding(); } catch { first = false; }
  if (first && !win.location.hash.startsWith('#/bienvenida')) win.location.hash = '#/bienvenida';
  router.start();
  app.refreshBadges();
  if (!first) processAndRefresh();
  return app;
}
