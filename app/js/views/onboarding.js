// Primera ejecución: (a) acceso a notificaciones + guía HyperOS, (b) cuentas con saldo, (c) tope, meta e ingreso.
import { h, clear } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { createAmountField } from '../ui/amount-field.js';
import { formatMXN } from '../core/money.js';
import { captureState, ACCOUNT_KIND_LABEL } from '../app/lib.js';
import { HYPEROS_STEPS } from './salud.js';
import { textField, selectField, toast, failToast, guarded } from './kit.js';

export const DEFAULT_ACCOUNT_ROWS = [
  { name: 'BBVA débito', kind: 'debit', bank: 'bbva', last4: '1428' },
  { name: 'Efectivo', kind: 'cash', bank: '', last4: '' },
];
const KINDS = ['debit', 'checking', 'savings', 'credit', 'cash', 'investment', 'other'].map((k) => ({ value: k, label: ACCOUNT_KIND_LABEL[k] }));
export const DEFAULT_BUDGET = { capCents: 2000000, goalCents: 1000000, incomeCents: 3000000 };

export function onboardingView(app) {
  return {
    title: 'Bienvenida', tab: 'inicio',
    render() {
      const svc = app.services;
      const host = h('div', null);
      let step = 1;
      let rows = [];
      let budget = null;
      const onVisible = () => { if (document.visibilityState === 'visible' && step === 1) paint(); };
      document.addEventListener('visibilitychange', onVisible);

      const stepper = () => h('p', { class: 't-label', 'aria-live': 'polite' }, `Paso ${step} de 3`);
      const go = (n) => { step = n; paint(); };

      function step1() {
        const st = captureState(svc.health(), app.now());
        const open = (which) => () => { if (svc.openSetting(which) === null) toast('No pude abrir esa pantalla desde la app. Búscala en los ajustes del teléfono.', 'error'); };
        return h('div', { class: 'stack' },
          h('h1', { class: 't-title' }, 'Lee tus avisos del banco'),
          h('p', null, 'La app apunta tus gastos sola leyendo las notificaciones de BBVA. Todo se queda en este teléfono: no tiene acceso a internet.'),
          h('div', { class: 'band band--atencion', role: 'status' }, icon(st.level === 'ok' ? 'check' : 'alert'), h('div', { class: 'band-msg' }, h('p', { class: 'mv-name' }, st.title), h('p', null, st.level === 'unknown' ? 'No pude consultar el estado. Puedes seguir y hacerlo después desde Ajustes.' : st.detail))),
          h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: open('notifications') }, 'Abrir acceso a notificaciones'),
          h('button', { class: 'btn btn--block', type: 'button', onclick: () => paint() }, 'Verificar de nuevo'),
          h('h2', { class: 't-label' }, 'Para que HyperOS no la apague'),
          ...HYPEROS_STEPS.map((p) => h('div', { class: 'notice' }, h('p', { class: 'mv-name' }, p.label), h('p', { class: 't-small' }, p.text), p.action ? h('button', { class: 'btn', type: 'button', onclick: open(p.id) }, p.action) : null)),
          h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: () => go(2) }, st.level === 'ok' ? 'Continuar' : 'Lo haré después, continuar'));
      }

      function newRow(base) {
        return {
          kind: base.kind,
          name: textField({ label: 'Nombre', value: base.name }),
          type: selectField({ label: 'Tipo', value: base.kind, options: KINDS }),
          bank: textField({ label: 'Banco (opcional)', value: base.bank || '' }),
          last4: textField({ label: 'Últimos 4 dígitos', value: base.last4 || '', inputmode: 'numeric', maxlength: 6 }),
          card: textField({ label: 'Últimos 4 de la tarjeta, si son otros', inputmode: 'numeric', maxlength: 6 }),
          balance: createAmountField({ label: base.kind === 'credit' ? 'Lo que debes hoy' : 'Saldo actual', valueCents: base.balanceCents ?? 0 }),
        };
      }
      function step2() {
        if (!rows.length) rows = DEFAULT_ACCOUNT_ROWS.map(newRow);
        const list = h('div', { class: 'stack' });
        rows.forEach((r, idx) => {
          const cash = r.type.get() === 'cash';
          list.append(h('section', { class: 'section', 'aria-label': `Cuenta ${idx + 1}` },
            h('div', { class: 'section-h' }, h('h2', { class: 't-label' }, `Cuenta ${idx + 1}`),
              rows.length > 1 ? h('button', { class: 'link-btn', type: 'button', 'aria-label': `Quitar cuenta ${idx + 1}`, onclick: () => { rows.splice(idx, 1); paint(); } }, 'Quitar') : null),
            h('div', { class: 'stack' }, r.name.el, r.type.el, cash ? null : r.bank.el, cash ? null : r.last4.el, cash ? null : r.card.el, r.balance.el)));
          if (!r.bound) { r.bound = true; r.type.select.addEventListener('change', () => { r.kind = r.type.get(); paint(); }); }
        });
        const next = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Continuar');
        guarded(next, async () => {
          if (rows.some((r) => !r.name.get().trim())) return failToast(new RangeError('Cada cuenta necesita un nombre.'));
          go(3);
        });
        return h('div', { class: 'stack' }, h('h1', { class: 't-title' }, 'Tus cuentas'),
          h('p', null, 'Con los últimos 4 dígitos, cada aviso del banco cae en su cuenta. El saldo es el de hoy; luego puedes conciliarlo.'),
          list,
          h('button', { class: 'btn btn--block', type: 'button', onclick: () => { rows.push(newRow({ name: '', kind: 'debit' })); paint(); } }, icon('plus', { size: 'sm' }), 'Agregar otra cuenta'),
          next, h('button', { class: 'btn btn--ghost btn--block', type: 'button', onclick: () => go(1) }, 'Atrás'));
      }

      function step3() {
        budget = budget || { cap: createAmountField({ label: 'Tope mensual de gasto', valueCents: DEFAULT_BUDGET.capCents }), goal: createAmountField({ label: 'Meta de ahorro mensual', valueCents: DEFAULT_BUDGET.goalCents }), income: createAmountField({ label: 'Ingreso mensual esperado', valueCents: DEFAULT_BUDGET.incomeCents }) };
        const sug = h('p', { class: 't-small', 'aria-live': 'polite' });
        const upd = () => { sug.textContent = `Tope sugerido: ${formatMXN(Math.max(0, (budget.income.getCents() ?? 0) - (budget.goal.getCents() ?? 0)))} (ingreso menos ahorro).`; };
        budget.income.input.addEventListener('input', upd); budget.goal.input.addEventListener('input', upd); upd();
        const finish = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, 'Empezar');
        guarded(finish, async () => {
          try {
            const accounts = rows.map((r) => ({ name: r.name.get().trim(), kind: r.type.get(), bank: r.bank.get().trim(), last4: r.last4.get(), extraLast4: r.card.get().trim() ? [r.card.get()] : [], balanceCents: r.balance.getCents() ?? 0 }));
            const res = await svc.setupAccounts(accounts, { now: app.now() });
            await svc.finishOnboarding({ capCents: budget.cap.getCents() ?? DEFAULT_BUDGET.capCents, goalCents: budget.goal.getCents() ?? 0, incomeCents: budget.income.getCents() ?? 0 });
            if (res.reassigned.assigned) toast(`${res.reassigned.assigned} movimiento${res.reassigned.assigned === 1 ? '' : 's'} ya capturado${res.reassigned.assigned === 1 ? '' : 's'} asignado${res.reassigned.assigned === 1 ? '' : 's'} a tus cuentas`);
            await app.afterOnboarding();
          } catch (e) { failToast(e, 'No se pudo guardar. Revisa los datos de las cuentas.'); }
        });
        return h('div', { class: 'stack' }, h('h1', { class: 't-title' }, 'Tu mes'),
          h('p', null, 'El tope es lo máximo que quieres gastar en el mes. Puedes cambiarlo cuando quieras en Ajustes.'),
          budget.cap.el, budget.goal.el, budget.income.el, sug, finish, h('button', { class: 'btn btn--ghost btn--block', type: 'button', onclick: () => go(2) }, 'Atrás'));
      }

      function paint() {
        clear(host);
        host.append(stepper(), step === 1 ? step1() : step === 2 ? step2() : step3());
        const hd = host.querySelector('h1'); if (hd) hd.setAttribute('tabindex', '-1');
      }
      paint();
      return { el: host, destroy() { document.removeEventListener('visibilitychange', onVisible); } };
    },
  };
}
