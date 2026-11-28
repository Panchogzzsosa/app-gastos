// Salud de captura: estado del servicio, pasos de HyperOS y avisos sin interpretar.
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { createEmptyState } from '../ui/states.js';
import { ago, dateTimeLabel } from '../app/lib.js';
import { asyncView, toast, failToast, guarded } from './kit.js';

const LEVEL_ICON = { ok: 'check', warn: 'alert', off: 'alert', unknown: 'clock' };
const LEVEL_TAG = { ok: 'tag tag--info', warn: 'tag', off: 'tag', unknown: 'tag tag--info' };

/** Pasos para HyperOS (los nombres de los menús cambian por versión). */
export const HYPEROS_STEPS = [
  { id: 'autostart', label: 'Inicio automático', text: 'Activa "Inicio automático" para Gastos, para que el servicio vuelva solo tras reiniciar.', action: 'Abrir inicio automático' },
  { id: 'battery', label: 'Batería sin restricciones', text: 'En Ahorro de batería de Gastos elige "Sin restricciones". Haz lo mismo con la app de BBVA.', action: 'Abrir ajustes de batería' },
  { id: 'recents', label: 'Bloquear en recientes', text: 'En la vista de apps recientes, mantén pulsada la tarjeta de Gastos y toca el candado, para que "limpiar todo" no la cierre.', action: null },
];

export function saludView(app) {
  return {
    title: 'Salud de captura', tab: 'inicio',
    render() {
      const svc = app.services;
      const v = asyncView({
        load: () => svc.loadHealth({ now: app.now() }),
        build: (d, reload) => {
          const st = d.state;
          const now = d.now;
          const root = h('div', null,
            h('a', { class: 'link-btn', href: '#/ajustes' }, icon('chevronLeft', { size: 'sm' }), 'Ajustes'),
            h('h1', { class: 't-title' }, 'Salud de captura'),
            h('div', { class: ['band', st.level === 'ok' ? 'band--atencion' : ''], role: 'status' }, icon(LEVEL_ICON[st.level] || 'clock'), h('div', { class: 'band-msg' }, h('p', { class: 'mv-name' }, st.title), h('p', null, st.detail))),
            h('p', { class: LEVEL_TAG[st.level] }, `Estado: ${{ ok: 'activa', warn: 'con problemas', off: 'apagada', unknown: 'sin datos' }[st.level]}`));
          const s = d.status;
          root.append(h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, 'Estado')),
            h('ul', { class: 'mv-list' },
              ...[
                ['Permiso de notificaciones', s ? (s.enabledInSettings ? 'Concedido' : 'No concedido') : 'Sin datos'],
                ['Servicio conectado', s ? (s.connectedNow ? 'Sí' : 'No') : 'Sin datos'],
                ['Último aviso leído', d.lastNotice ? `${dateTimeLabel(d.lastNotice)} (${ago(d.lastNotice, now)})` : 'Ninguno todavía'],
                ['Última conexión', s && s.lastConnectedAt ? ago(s.lastConnectedAt, now) : '—'],
                ['Última desconexión', s && s.lastDisconnectedAt ? ago(s.lastDisconnectedAt, now) : '—'],
                ['Avisos guardados', `${d.counts.total} (${d.counts.parsed} leídos, ${d.counts.failed} sin interpretar, ${d.counts.ignored} ignorados${d.counts.pendiente ? `, ${d.counts.pendiente} por procesar` : ''})`],
              ].map(([k, val]) => h('li', { class: 'mv' }, h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, k), h('span', { class: 'mv-meta' }, val)))))));
          const open = (which) => () => { const r = svc.openSetting(which); if (r === null) toast('No pude abrir esa pantalla desde la app. Búscala en los ajustes del teléfono.', 'error'); };
          const verify = h('button', { class: 'btn', type: 'button', onclick: async () => { await reload(); toast('Estado actualizado'); } }, 'Verificar de nuevo');
          root.append(h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, 'Acceso a notificaciones')),
            h('div', { class: 'stack' }, h('p', null, 'Sin este permiso la app no puede leer los avisos de BBVA. Si el sistema lo marca como "restringido", permítelo desde Info de la app > menú de tres puntos.'),
              h('button', { class: 'btn btn--primary', type: 'button', onclick: open('notifications') }, 'Abrir acceso a notificaciones'), verify)));
          root.append(h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, 'Pasos en HyperOS')),
            h('div', { class: 'stack' }, ...HYPEROS_STEPS.map((p) => h('div', { class: 'notice' }, h('p', { class: 'mv-name' }, p.label), h('p', { class: 't-small' }, p.text), p.action ? h('button', { class: 'btn', type: 'button', onclick: open(p.id) }, p.action) : null)))));

          const failed = h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, 'Avisos sin interpretar'), h('span', { class: 'sub' }, String(d.failed.length))));
          if (!d.failed.length) failed.append(createEmptyState({ message: 'Todos los avisos se pudieron leer.', iconName: 'check' }));
          else {
            const retryAll = h('button', { class: 'btn', type: 'button' }, 'Reintentar todos');
            guarded(retryAll, async () => { const r = await svc.retryAllFailed({ now: app.now() }); toast(r.error ? 'No se pudo reprocesar.' : `Reprocesados: ${r.parsed ?? 0} leídos`, r.error ? 'error' : 'info'); await reload(); });
            failed.append(retryAll, h('ul', { class: 'stack' }, d.failed.map((r) => {
              const retry = h('button', { class: 'btn', type: 'button' }, 'Reintentar');
              guarded(retry, async () => { try { const x = await svc.retryRaw(r.id, { now: app.now() }); toast(x.parsed ? 'Aviso leído' : 'Sigue sin poder interpretarse'); await reload(); } catch (e) { failToast(e); } });
              const drop = h('button', { class: 'btn btn--ghost', type: 'button' }, 'Descartar');
              guarded(drop, async () => { try { await svc.dismissRaw(r.id, { now: app.now() }); toast('Aviso descartado'); await reload(); } catch (e) { failToast(e); } });
              return h('li', { class: 'notice' }, h('p', { class: 't-small' }, `${dateTimeLabel(r.post_time)}${r.redacted ? ' · contenido oculto por el sistema' : ''}`),
                r.title ? h('p', { class: 'mv-name' }, r.title) : null, r.text ? h('p', null, r.text) : null, r.big_text && r.big_text !== r.text ? h('p', { class: 't-small' }, r.big_text) : null,
                h('div', { class: 'review-actions' }, retry, drop));
            })));
          }
          root.append(failed);
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}
