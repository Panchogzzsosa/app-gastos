// Rutas y entradas de "Más" de las vistas de inteligencia. Integración: ver informe del agente.
import { metasView, metaDetalleView } from './insights-metas.js';
import { deudasView } from './insights-deudas.js';
import { patrimonioView } from './insights-patrimonio.js';
import { reportesView } from './insights-reportes.js';
import { proyeccionView } from './insights-proyeccion.js';
import { asistenteView } from './insights-asistente.js';

/** Se mezcla en buildRoutes: { ...buildRoutes(app), ...insightsRoutes(app) }. Requiere app.insights. */
export function insightsRoutes(app) {
  return {
    '/metas': metasView(app),
    '/metas/:id': metaDetalleView(app),
    '/deudas': deudasView(app),
    '/patrimonio': patrimonioView(app),
    '/reportes': reportesView(app),
    '/proyeccion': proyeccionView(app),
    '/asistente': asistenteView(app),
  };
}

/** Entradas para la hoja "Más" (mismo formato que MAS_ITEMS; iconos que existen en ui/icons.js). */
export const insightsMoreEntries = [
  { label: 'Metas de ahorro', href: '#/metas', icon: 'target', hint: 'Cuánto juntar y cuándo llegas' },
  { label: 'Deudas y préstamos', href: '#/deudas', icon: 'alert', hint: 'Simulador avalancha y bola de nieve' },
  { label: 'Patrimonio', href: '#/patrimonio', icon: 'home', hint: 'Lo que tienes menos lo que debes' },
  { label: 'Reportes', href: '#/reportes', icon: 'list', hint: 'Categorías, comercios, tendencia y flujo' },
  { label: 'Proyección', href: '#/proyeccion', icon: 'clock', hint: 'Saldo a 30, 60 y 90 días' },
  { label: 'Asistente', href: '#/asistente', icon: 'spark', hint: 'Pregunta sobre tus finanzas' },
];
