// Tabla de rutas: una vista por archivo en app/js/views/.
import { inicioView } from '../views/inicio.js';
import { movimientosView } from '../views/movimientos.js';
import { revisionView } from '../views/revision.js';
import { cuentasView, cuentaDetalleView } from '../views/cuentas.js';
import { ajustesView } from '../views/ajustes.js';
import { saludView } from '../views/salud.js';
import { reglasView } from '../views/reglas.js';
import { presupuestosView } from '../views/presupuestos.js';
import { onboardingView } from '../views/onboarding.js';
import { planRoutes } from '../views/plan-routes.js';
import { insightsRoutes } from '../views/insights-routes.js';
import { backupRoutes } from '../views/backup-view.js';

export function buildRoutes(app) {
  const base = {
    '/inicio': inicioView(app),
    '/movimientos': movimientosView(app),
    '/presupuestos': presupuestosView(app),
    '/revision': revisionView(app),
    '/cuentas': cuentasView(app),
    '/cuentas/:id': cuentaDetalleView(app),
    '/ajustes': ajustesView(app),
    '/ajustes/captura': saludView(app),
    '/ajustes/reglas': reglasView(app),
    '/bienvenida': onboardingView(app),
  };
  // Planeación, analítica y respaldo necesitan la base de datos real: en modo demostración no se registran.
  if (!app.plan) return base;
  return { ...base, ...planRoutes(app), ...insightsRoutes(app), ...backupRoutes(app) };
}
