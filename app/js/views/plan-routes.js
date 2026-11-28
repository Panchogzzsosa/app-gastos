// Rutas y entradas del menú "Más" de la fase de planeación. El líder las integra en routes.js / mas.js.
import { planPresupuestosView } from './plan-presupuestos.js';
import { planSuscripcionesView } from './plan-suscripciones.js';
import { planCalendarioView } from './plan-calendario.js';
import { planTarjetasView, planTarjetaDetalleView } from './plan-tarjetas.js';

/** app debe traer `app.plan` (createPlanService). */
export function planRoutes(app) {
  return {
    '/presupuestos': planPresupuestosView(app),
    '/suscripciones': planSuscripcionesView(app),
    '/calendario': planCalendarioView(app),
    '/tarjetas': planTarjetasView(app),
    '/tarjetas/:id': planTarjetaDetalleView(app),
  };
}

export const planMoreEntries = [
  { id: 'suscripciones', label: 'Suscripciones', hint: 'Pagos recurrentes, total al mes y sugerencias', href: '#/suscripciones', icon: 'rule' },
  { id: 'calendario', label: 'Calendario', hint: 'Pagos, cortes y fechas límite', href: '#/calendario', icon: 'clock' },
  { id: 'tarjetas', label: 'Tarjetas de crédito', hint: 'Corte, pago sin intereses y meses sin intereses', href: '#/tarjetas', icon: 'copy' },
];
