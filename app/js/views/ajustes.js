// Ajustes: tope, meta, ingreso esperado, apariencia, bloqueo, respaldo y accesos a captura y reglas.
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { createAmountField } from '../ui/amount-field.js';
import { createSwitch } from '../ui/switch.js';
import { applyPrefs } from '../ui/motion.js';
import { formatMXN } from '../core/money.js';
import { asyncView, segmented, toast, failToast, guarded } from './kit.js';

const section = (title, ...kids) => h('section', { class: 'section' }, h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, title)), h('div', { class: 'stack' }, ...kids));
const link = (href, text, hint) => h('a', { class: 'mv pressable', href }, h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, text), hint ? h('span', { class: 'mv-meta' }, hint) : null), icon('chevronRight'));

export function ajustesView(app) {
  return {
    title: 'Ajustes', tab: 'inicio',
    render() {
      const svc = app.services;
      const v = asyncView({
        load: () => svc.loadSettings(),
        build: (s) => {
          const cap = createAmountField({ label: 'Tope mensual de gasto', valueCents: s.capCents });
          const goal = createAmountField({ label: 'Meta de ahorro mensual', valueCents: s.goalCents });
          const income = createAmountField({ label: 'Ingreso mensual esperado', valueCents: s.incomeCents });
          const hint = h('p', { class: 't-small' }, `Tope sugerido (ingreso − ahorro): ${formatMXN(s.suggestedCapCents)}`);
          const useSuggested = h('button', { class: 'btn btn--ghost', type: 'button', onclick: () => cap.setCents(Math.max(0, (income.getCents() ?? s.incomeCents) - (goal.getCents() ?? s.goalCents))) }, 'Usar el tope sugerido');
          const save = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Guardar presupuesto');
          guarded(save, async () => {
            try {
              await svc.saveBudget({ capCents: cap.getCents() ?? 0, goalCents: goal.getCents() ?? 0, incomeCents: income.getCents() ?? 0 });
              toast('Presupuesto guardado'); await app.refreshBadges();
            } catch (e) { failToast(e); }
          });

          const setPref = async (key, value) => {
            try { const p = await svc.setPref(key, value); applyPrefs(p); } catch (e) { failToast(e); }
          };
          const rm = createSwitch({ label: 'Reducir movimiento', hint: 'Sin animaciones ni conteos', checked: s.prefs.reduceMotion, onChange: (on) => setPref('reduceMotion', on) });
          const ng = createSwitch({ label: 'Sin vidrio', hint: 'Fondos opacos en lugar de translúcidos', checked: s.prefs.noGlass, onChange: (on) => setPref('noGlass', on) });
          const light = createSwitch({ label: 'Tema claro', checked: s.prefs.theme === 'light', onChange: (on) => setPref('theme', on ? 'light' : 'dark') });
          const scale = segmented({ label: 'Tamaño de letra', items: [{ id: 1, label: '100 %' }, { id: 1.3, label: '130 %' }, { id: 2, label: '200 %' }], value: s.prefs.fontScale, onChange: (v2) => setPref('fontScale', v2) });

          const lock = createSwitch({
            label: 'Bloqueo biométrico', hint: s.lockAvailable ? 'Pide huella o PIN al abrir la app' : 'Solo disponible en el teléfono',
            checked: s.lockEnabled, onChange: async (on) => { try { await svc.setLock(on); toast(on ? 'Bloqueo activado' : 'Bloqueo desactivado'); } catch (e) { failToast(e); } },
          });
          if (!s.lockAvailable) lock.input.disabled = true;
          const bk = h('button', { class: 'btn btn--block', type: 'button' }, 'Crear respaldo ahora');
          const bkOut = h('p', { class: 't-small', 'aria-live': 'polite' });
          guarded(bk, async () => {
            try { const r = await svc.backup(); bkOut.textContent = r.path ? `Respaldo creado: ${r.path}` : 'Respaldo creado.'; toast('Respaldo creado'); } catch (e) { failToast(e, 'No se pudo crear el respaldo.'); }
          });

          return h('div', null, h('h1', { class: 't-title' }, 'Ajustes'),
            section('Presupuesto del mes', cap.el, goal.el, income.el, hint, useSuggested, save),
            section('Captura de avisos', link('#/ajustes/captura', 'Salud de captura', 'Permiso, último aviso y avisos sin interpretar')),
            section('Reglas de categorías', link('#/ajustes/reglas', 'Reglas', 'Lista, editar y desactivar')),
            section('Apariencia', rm.el, ng.el, light.el, h('div', { class: 'field' }, h('p', { class: 'field-label' }, 'Tamaño de letra'), scale.el)),
            section('Seguridad y respaldo', lock.el, link('#/ajustes/respaldo', 'Respaldo y datos', 'Exportar cifrado, CSV, restaurar y borrar todo'),
              h('p', { class: 't-small' }, 'Todo se guarda solo en este teléfono. La app no tiene acceso a internet.')),
            section('Cuentas', link('#/cuentas', 'Cuentas y tarjetas', 'Saldos, alias y conciliación')));
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}
