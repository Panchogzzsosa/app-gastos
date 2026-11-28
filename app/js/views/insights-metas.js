// Metas de ahorro: lista, detalle con aportes y proyección (la cuenta de interés es siempre PROYECCIÓN).
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet } from '../ui/sheet.js';
import { createAmountField } from '../ui/amount-field.js';
import { createProgressBar } from '../ui/progress.js';
import { createEmptyState } from '../ui/states.js';
import { formatMXN } from '../core/money.js';
import { asyncView, textField, toast, failToast, confirmSheet, guarded } from './kit.js';
import { createLineChart } from './insights-charts.js';
import { backLink, pageHead, section, stat, statRow, note, projectionTag, fmtDate, fmtMonths, fmtPct, errText } from './insights-ui.js';
import { dateFromInput, dateInputValue } from '../app/lib.js';

function goalForm(app, { goal = null, onSaved } = {}) {
  const name = textField({ label: 'Nombre', value: goal?.name ?? '', placeholder: 'Ej. Fondo de emergencia', maxlength: 80 });
  const target = createAmountField({ label: 'Cuánto quieres juntar', valueCents: goal?.targetCents ?? null });
  const date = textField({ label: 'Fecha límite (opcional)', type: 'date', value: goal?.targetDate ? dateInputValue(goal.targetDate) : '' });
  const err = h('p', { class: 't-small ins-error', role: 'alert' });
  const save = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, goal ? 'Guardar cambios' : 'Crear meta');
  let sheet;
  guarded(save, async () => {
    err.textContent = '';
    try {
      const d = date.get();
      await app.insights.saveGoal({ id: goal?.id, name: name.get(), targetCents: target.getCents() ?? 0, targetDate: d ? dateFromInput(d, app.now()) : null }, { now: app.now() });
      sheet.close('saved'); toast(goal ? 'Meta actualizada' : 'Meta creada');
      if (onSaved) await onSaved();
    } catch (e) { err.textContent = errText(e, 'No se pudo guardar la meta.'); failToast(e, 'No se pudo guardar la meta.'); }
  });
  sheet = openSheet({ title: goal ? 'Editar meta' : 'Nueva meta', detent: 'full', content: h('div', { class: 'ins-stack' }, name.el, target.el, date.el, err, save) });
}

function contributeSheet(app, goal, sign, onDone) {
  const amt = createAmountField({ label: sign > 0 ? 'Cuánto aportas' : 'Cuánto retiras', autofocus: true });
  const err = h('p', { class: 't-small ins-error', role: 'alert' });
  const go = h('button', { class: 'btn btn--primary btn--block', type: 'button' }, sign > 0 ? 'Registrar aporte' : 'Registrar retiro');
  let sheet;
  guarded(go, async () => {
    err.textContent = '';
    try {
      const c = amt.getCents();
      if (!c) throw new RangeError('Escribe un monto mayor a cero.');
      await app.insights.contributeToGoal(goal.id, { amountCents: sign * c, ts: app.now() });
      sheet.close('saved'); toast(sign > 0 ? 'Aporte registrado' : 'Retiro registrado');
      await onDone();
    } catch (e) { err.textContent = errText(e, 'No se pudo registrar.'); }
  });
  sheet = openSheet({ title: `${goal.name}`, detent: 'half', content: h('div', { class: 'ins-stack' }, h('p', { class: 't-small' }, 'Es un registro de tu meta; no crea un movimiento en tus cuentas.'), amt.el, err, go) });
}

const goalCard = (g) => {
  const bar = createProgressBar({ value: g.targetCents > 0 ? g.savedCents / g.targetCents : 0, label: `Avance de ${g.name}`, valueText: `${Math.round(g.percent)} % de la meta`, animate: false });
  return h('li', null, h('a', { class: 'ins-card pressable', href: `#/metas/${g.id}` },
    h('span', { class: 'ins-card-top' }, h('span', { class: 'mv-name' }, g.name), h('span', { class: 'num' }, fmtPct(g.percent / 100))),
    bar.el,
    h('span', { class: 't-small' }, `${formatMXN(g.savedCents)} de ${formatMXN(g.targetCents)}${g.done ? ' · ¡Meta lograda!' : g.targetDate ? ` · para el ${fmtDate(g.targetDate)}${g.overdue ? ' (ya pasó)' : ''}` : ''}`),
    g.suggestedCents != null && !g.done ? h('span', { class: 't-small' }, `Aporte sugerido: ${formatMXN(g.suggestedCents)} al mes`) : null));
};

export function metasView(app) {
  return {
    title: 'Metas de ahorro', tab: 'inicio',
    render() {
      const v = asyncView({
        load: () => app.insights.loadGoals({ now: app.now() }),
        build: (d, reload) => {
          const root = h('div', null, backLink('#/inicio', 'Inicio'), pageHead('Metas de ahorro', 'Ponle nombre y fecha a lo que quieres juntar.'));
          root.append(h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: () => goalForm(app, { onSaved: reload }) }, icon('plus', { size: 'sm' }), 'Nueva meta'));
          if (!d.goals.length) root.append(createEmptyState({ message: 'Aún no tienes metas. Crea la primera y te digo cuánto aportar cada mes.', iconName: 'target' }));
          else root.append(section('Tus metas', `${formatMXN(d.totals.savedCents)} de ${formatMXN(d.totals.targetCents)}`, h('ul', { class: 'ins-cards' }, d.goals.map(goalCard))));
          // Cuenta de interés (proyección)
          const it = d.interest;
          const monthly = createAmountField({ label: 'Si aportas al mes', valueCents: it.suggestedMonthlyCents });
          const out = h('div', { class: 'ins-stack', 'aria-live': 'polite' });
          const draw = async () => {
            try {
              const p = await app.insights.projectInterest({ monthlyCents: monthly.getCents() ?? 0, months: 12, startCents: it.startCents, now: app.now() });
              out.replaceChildren(
                statRow(stat({ label: 'En 12 meses', value: formatMXN(p.finalCents) }), stat({ label: 'Intereses estimados', value: formatMXN(p.interestCents) })),
                createLineChart({ series: [{ id: 'p', label: 'Proyección', values: p.points.map((x) => x.balanceCents), dash: true }], xFirst: 'Hoy', xLast: 'En 12 meses', title: 'Proyección de tu cuenta de interés', summary: `De ${formatMXN(p.startCents)} a ${formatMXN(p.finalCents)}.`, baseline: 'min', tableHeaders: ['Mes', 'Saldo proyectado'], tableRows: p.points.map((x) => [`Mes ${x.month}`, formatMXN(x.balanceCents)]) }).el);
            } catch (e) { out.replaceChildren(note(errText(e, 'No se pudo calcular la proyección.'), { tone: 'atencion' })); }
          };
          monthly.input.addEventListener('change', draw);
          monthly.input.addEventListener('input', draw);
          root.append(section('Tu cuenta de interés', null, projectionTag(`Proyección a ${Math.round(it.annualRate * 100)} % anual`),
            note('Son cálculos estimados con aportes mensuales; los intereses no se registran como movimientos hasta que el banco los abone.'),
            it.accounts.length ? h('p', { class: 't-small' }, `Saldo actual: ${formatMXN(it.startCents)} (${it.accounts.map((a) => a.name).join(', ')})`) : note('No tienes una cuenta de ahorro; la proyección parte de cero.'),
            monthly.el, out));
          draw();
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}

export function metaDetalleView(app) {
  return {
    title: 'Meta', tab: 'inicio',
    render(ctx) {
      const id = Number(ctx.params.id);
      let manual = null;
      const v = asyncView({
        load: () => app.insights.loadGoal(id, { now: app.now(), monthlyCents: manual }),
        build: (d, reload) => {
          if (!d) return createEmptyState({ message: 'Esa meta no existe.', actionLabel: 'Ver metas', onAction: () => app.go('#/metas') });
          const g = d.goal, sim = d.simulation;
          const bar = createProgressBar({ value: g.targetCents > 0 ? g.savedCents / g.targetCents : 0, label: 'Avance de la meta', valueText: `${Math.round(g.percent)} % de la meta` });
          const root = h('div', null, backLink('#/metas', 'Metas'), pageHead(g.name, g.done ? '¡Meta lograda!' : g.targetDate ? `Para el ${fmtDate(g.targetDate)}${g.overdue ? ' (la fecha ya pasó)' : ''}` : 'Sin fecha límite'),
            h('p', { class: 'review-amount' }, formatMXN(g.savedCents)), h('p', { class: 't-small' }, `de ${formatMXN(g.targetCents)} · faltan ${formatMXN(g.remainingCents)}`), bar.el);
          root.append(h('div', { class: 'review-actions' },
            h('button', { class: 'btn btn--primary', type: 'button', onclick: () => contributeSheet(app, g, 1, reload) }, 'Aportar'),
            h('button', { class: 'btn', type: 'button', onclick: () => contributeSheet(app, g, -1, reload) }, 'Retirar'),
            h('button', { class: 'btn', type: 'button', onclick: () => goalForm(app, { goal: g, onSaved: reload }) }, 'Editar'),
            h('button', { class: 'btn', type: 'button', onclick: async () => { try { await app.insights.archiveGoal(id, !g.archived); toast(g.archived ? 'Meta restaurada' : 'Meta archivada'); if (!g.archived) app.go('#/metas'); else await reload(); } catch (e) { failToast(e); } } }, g.archived ? 'Restaurar' : 'Archivar'),
            h('button', { class: 'btn btn--danger', type: 'button', onclick: () => confirmSheet({ title: 'Eliminar meta', message: `¿Eliminar «${g.name}» y sus aportes? No se puede deshacer.`, confirmLabel: 'Eliminar', onConfirm: async () => { try { await app.insights.deleteGoal(id); toast('Meta eliminada'); app.go('#/metas'); } catch (e) { failToast(e); } } }) }, 'Eliminar')));
          if (!g.done) {
            const monthly = createAmountField({ label: 'Si aportas al mes', valueCents: d.monthlyCents || null });
            const apply = h('button', { class: 'btn', type: 'button' }, 'Calcular');
            guarded(apply, async () => { manual = monthly.getCents() ?? 0; await reload(); });
            const src = { pace: 'tu ritmo de los últimos 3 meses', suggested: 'el aporte sugerido', manual: 'el monto que escribiste', none: 'sin aportes' }[d.monthlySource];
            const lines = [];
            if (g.suggestedCents != null) lines.push(`Para llegar a tiempo: ${formatMXN(g.suggestedCents)} al mes (sin intereses) o ${formatMXN(g.suggestedWithInterestCents)} con ${Math.round(d.annualRate * 100)} % anual.`);
            if (sim.estimate) lines.push(`Aportando ${formatMXN(d.monthlyCents)} al mes (${src}) la alcanzas en ${fmtMonths(sim.estimate.months)}, hacia el ${fmtDate(sim.estimate.date)}.`);
            else lines.push('Con ese aporte no se alcanza la meta. Prueba con un monto mayor.');
            if (sim.estimateWithInterest) lines.push(`Con intereses a ${Math.round(d.annualRate * 100)} % anual: en ${fmtMonths(sim.estimateWithInterest.months)} (proyección).`);
            root.append(section('Qué sigue', null, ...lines.map((t) => h('p', null, t)), monthly.el, apply));
            if (sim.estimate || sim.estimateWithInterest) {
              const n = sim.plain.points.length;
              root.append(section('Proyección', null, projectionTag(),
                createLineChart({ series: [{ id: 'a', label: 'Sin intereses', values: sim.plain.points.map((p) => p.balanceCents) }, { id: 'b', label: `Con ${Math.round(d.annualRate * 100)} % anual (proyección)`, values: sim.withInterest.points.map((p) => p.balanceCents), dash: true }],
                  refLines: [{ cents: g.targetCents, label: 'Meta' }], xFirst: 'Hoy', xLast: `En ${n - 1} meses`, title: `Proyección de ${g.name}`, summary: `Con ${formatMXN(d.monthlyCents)} al mes.`,
                  tableHeaders: ['Mes', 'Sin intereses', 'Con intereses'], tableRows: sim.plain.points.map((p, i) => [`Mes ${p.month}`, formatMXN(p.balanceCents), formatMXN(sim.withInterest.points[i].balanceCents)]) }).el));
            }
          }
          root.append(section('Aportes recientes', String(d.contributions.length), d.contributions.length
            ? h('ul', { class: 'mv-list' }, d.contributions.map((c) => h('li', { class: 'mv' }, h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, c.amountCents > 0 ? 'Aporte' : 'Retiro'), h('span', { class: 'mv-meta' }, fmtDate(c.ts))),
              h('span', { class: ['mv-amt', c.amountCents > 0 && 'mv-amt--in'] }, `${c.amountCents > 0 ? '+' : '−'}${formatMXN(Math.abs(c.amountCents))}`))))
            : h('p', { class: 't-small' }, 'Aún no registras aportes.')));
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}
