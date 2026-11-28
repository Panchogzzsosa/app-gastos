// Deudas y préstamos: lista, simulador avalancha vs bola de nieve y costo de pagar solo el mínimo.
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheet.js';
import { createAmountField } from '../ui/amount-field.js';
import { createEmptyState } from '../ui/states.js';
import { formatMXN } from '../core/money.js';
import { asyncView, textField, toast, failToast, confirmSheet, guarded } from './kit.js';
import { backLink, pageHead, section, stat, statRow, note, kvList, dataTable, fmtDate, fmtMonths, errText } from './insights-ui.js';

function debtForm(app, { debt = null, onSaved } = {}) {
  const name = textField({ label: 'Nombre', value: debt?.name ?? '', placeholder: 'Ej. Préstamo del auto', maxlength: 80 });
  const balance = createAmountField({ label: 'Saldo que debes hoy', valueCents: debt?.balanceCents ?? null });
  const apr = textField({ label: 'Tasa anual (%)', value: debt ? String(debt.aprPercent) : '', inputmode: 'decimal', placeholder: '45' });
  const min = createAmountField({ label: 'Pago mínimo mensual (opcional)', valueCents: debt?.minPaymentCents || null });
  const day = textField({ label: 'Día de pago (1-31, opcional)', value: debt?.dueDay ? String(debt.dueDay) : '', inputmode: 'numeric', maxlength: 2 });
  const err = h('p', { class: 't-small ins-error', role: 'alert' });
  const save = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, debt ? 'Guardar cambios' : 'Agregar deuda');
  let sheet;
  guarded(save, async () => {
    err.textContent = '';
    try {
      const rate = apr.get().trim() === '' ? 0 : Number(apr.get().replace(',', '.'));
      await app.insights.saveDebt({ id: debt?.id, name: name.get(), balanceCents: balance.getCents() ?? 0, aprPercent: rate, minPaymentCents: min.getCents() ?? 0, dueDay: day.get().trim() ? Number(day.get()) : null }, { now: app.now() });
      sheet.close('saved'); toast(debt ? 'Deuda actualizada' : 'Deuda agregada');
      if (onSaved) await onSaved();
    } catch (e) { err.textContent = errText(e, 'No se pudo guardar la deuda.'); }
  });
  sheet = openSheet({ title: debt ? 'Editar deuda' : 'Nueva deuda', detent: 'full', content: h('div', { class: 'ins-stack' }, name.el, balance.el, apr.el, min.el, day.el, h('p', { class: 't-small' }, 'Convención: tasa nominal mensual = anual ÷ 12. Si no pones mínimo, se estima 2 % del saldo más el interés.'), err, save) });
}

function debtRowEl(app, d, reload) {
  const sub = [`${d.aprPercent} % anual`, d.nextDueAt ? `paga el ${fmtDate(d.nextDueAt)}` : null].filter(Boolean).join(' · ');
  const mo = d.minimumOnly;
  const only = mo.neverPaidOff ? 'Pagando solo el mínimo nunca se liquida: el interés es mayor que el pago.' : `Solo el mínimo: ${fmtMonths(mo.months)} y ${formatMXN(mo.totalInterestCents)} de interés (terminas el ${fmtDate(mo.payoffDate)}).`;
  return h('li', { class: 'ins-card' },
    h('span', { class: 'ins-card-top' }, h('span', { class: 'mv-name' }, d.name), h('span', { class: 'num' }, formatMXN(d.balanceCents))),
    h('span', { class: 't-small' }, sub), h('span', { class: ['t-small', mo.neverPaidOff && 'ins-warn'] }, d.balanceCents > 0 ? only : 'Liquidada'),
    h('div', { class: 'ins-actions' },
      h('button', { class: 'btn', type: 'button', 'aria-label': `Editar ${d.name}`, onclick: () => debtForm(app, { debt: d, onSaved: reload }) }, 'Editar'),
      h('button', { class: 'btn', type: 'button', 'aria-label': `Archivar ${d.name}`, onclick: async () => { try { await app.insights.archiveDebt(d.id); toast('Deuda archivada'); await reload(); } catch (e) { failToast(e); } } }, 'Archivar'),
      h('button', { class: 'btn btn--danger', type: 'button', 'aria-label': `Eliminar ${d.name}`, onclick: () => confirmSheet({ title: 'Eliminar deuda', message: `¿Eliminar «${d.name}»?`, onConfirm: async () => { try { await app.insights.deleteDebt(d.id); toast('Deuda eliminada'); await reload(); } catch (e) { failToast(e); } } }) }, 'Eliminar')));
}

function strategyTable(s) {
  return dataTable({ caption: 'Orden de pago', headers: ['Deuda', 'Orden', 'Liquidada'], rows: s.order.map((o) => [o.name, `${o.position}`, o.paidOffDate ? fmtDate(o.paidOffDate) : '—']), numericFrom: 1 });
}

export function deudasView(app) {
  return {
    title: 'Deudas y préstamos', tab: 'inicio',
    render() {
      let budget = null;
      const v = asyncView({
        load: async () => ({ list: await app.insights.loadDebts({ now: app.now() }), sim: await app.insights.simulateDebts({ monthlyBudgetCents: budget, now: app.now() }).catch((e) => ({ error: errText(e, 'No se pudo simular.') })) }),
        build: ({ list, sim }, reload) => {
          const root = h('div', null, backLink('#/inicio', 'Inicio'), pageHead('Deudas y préstamos', 'Cuánto debes, cuánto cuesta y cuál pagar primero.'),
            h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: () => debtForm(app, { onSaved: reload }) }, icon('plus', { size: 'sm' }), 'Agregar deuda'));
          const live = list.debts.filter((d) => !d.archived);
          if (!live.length) { root.append(createEmptyState({ message: 'No tienes deudas registradas. Las tarjetas de crédito ya aparecen en Cuentas.', iconName: 'check' })); return root; }
          root.append(statRow(stat({ label: 'Debes', value: formatMXN(list.totals.balanceCents) }), stat({ label: 'Mínimos del mes', value: formatMXN(list.totals.minimumsCents) }), stat({ label: 'Interés al mes', value: formatMXN(list.totals.monthlyInterestCents), tone: 'atencion' })));
          root.append(section('Tus deudas', String(live.length), h('ul', { class: 'ins-cards' }, live.map((d) => debtRowEl(app, d, reload)))));

          // Simulador
          const amt = createAmountField({ label: 'Cuánto puedes pagar al mes en total', valueCents: sim.monthlyBudgetCents || null });
          const go = h('button', { class: 'btn btn--primary', type: 'button' }, 'Simular');
          guarded(go, async () => { budget = amt.getCents(); if (!budget) { toast('Escribe cuánto puedes pagar al mes.', 'error'); return; } await reload(); });
          const body = [h('p', { class: 't-small' }, 'Avalancha: pagas primero la deuda con mayor tasa (cuesta menos). Bola de nieve: primero la de menor saldo (más motivación).'), amt.el, go];
          if (sim.error) body.push(note(sim.error, { tone: 'atencion' }));
          else if (!sim.empty && sim.feasible === false && sim.reason === 'budget_below_minimums') body.push(note(`Con ${formatMXN(sim.monthlyBudgetCents)} no alcanzas los pagos mínimos (${formatMXN(sim.minimumsCents)}). Sube el presupuesto para simular.`, { tone: 'atencion' }));
          else if (!sim.empty && sim.feasible === false) body.push(note('Con ese presupuesto alguna deuda nunca se liquida: el interés supera lo que pagas.', { tone: 'atencion' }));
          else if (!sim.empty) {
            const a = sim.avalanche, s = sim.snowball;
            body.push(statRow(stat({ label: 'Avalancha termina', value: fmtDate(a.payoffDate), hint: `${fmtMonths(a.months)} · interés ${formatMXN(a.totalInterestCents)}` }), stat({ label: 'Bola de nieve termina', value: fmtDate(s.payoffDate), hint: `${fmtMonths(s.months)} · interés ${formatMXN(s.totalInterestCents)}` })));
            body.push(h('p', null, sim.interestSavedByAvalancheCents > 0 ? `La avalancha te ahorra ${formatMXN(sim.interestSavedByAvalancheCents)} de intereses frente a la bola de nieve.` : 'Con tus deudas, las dos estrategias cuestan lo mismo.'));
            const mo = sim.minimumOnly;
            body.push(mo.neverPaidOff ? note('Pagando solo los mínimos, al menos una deuda nunca se liquida.', { tone: 'atencion' })
              : h('p', null, `Pagando solo el mínimo de cada deuda terminarías en ${fmtMonths(mo.months)} (${fmtDate(mo.payoffDate)}) con ${formatMXN(mo.totalInterestCents)} de interés${sim.savedVsMinimumCents > 0 ? `; con la avalancha ahorras ${formatMXN(sim.savedVsMinimumCents)}` : ''}.`));
            body.push(h('h3', { class: 't-label' }, 'Avalancha'), strategyTable(a), h('h3', { class: 't-label' }, 'Bola de nieve'), strategyTable(s));
            body.push(kvList([['Presupuesto mensual', formatMXN(sim.monthlyBudgetCents)], ['Pagos mínimos', formatMXN(sim.minimumsCents)], ['Extra sobre mínimos', formatMXN(sim.extraCents)]]));
          }
          root.append(section('Simulador de pago', 'Estimación', ...body));
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}
