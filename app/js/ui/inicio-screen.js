import { h } from './dom.js';
import { icon } from './icons.js';
import { createHeroAmount } from './hero-amount.js';
import { createProgressBar, progressTone } from './progress.js';
import { createMovementRow } from './movement-row.js';
import { signedMXN, compactMXN } from './format.js';
import { formatMXN } from '../core/money.js';
import { monthName } from './format.js';

/**
 * Cálculo del ritmo (puro, centavos enteros). dayOfMonth cuenta el día de hoy (1..daysTotal).
 * Los días que quedan incluyen hoy. dailyAllowed se trunca (nunca promete de más).
 */
export function computePace({ budgetCents, spentCents, daysTotal, dayOfMonth, committedCents = 0 }) {
  const remaining = budgetCents - spentCents;
  const daysLeft = Math.max(1, daysTotal - dayOfMonth + 1);
  const available = remaining - committedCents;
  const dailyAllowed = available > 0 ? Math.floor(available / daysLeft) : 0;
  const plannedSpent = Math.round((budgetCents * dayOfMonth) / daysTotal);
  const planRatio = dayOfMonth / daysTotal;
  const spentRatio = budgetCents > 0 ? spentCents / budgetCents : 0;
  return {
    remaining, daysLeft, dailyAllowed, plannedSpent, planRatio, spentRatio,
    diffVsPlan: plannedSpent - spentCents,     // >0: por debajo del plan (bien)
    tone: progressTone(spentRatio, planRatio),
  };
}

/**
 * Pantalla Inicio "Cuánto me queda para gastar" (wireframe A). Presentacional: recibe datos, no los consulta.
 * renderInicio(data, handlers) -> {el, hero, progress}
 * data: {year, month, budgetCents, spentCents, daysTotal, dayOfMonth, committedCents, incomeInCents, incomeExpectedCents,
 *        todayRows:[movement], todaySubtotalCents, uncategorized:{count,cents}, toReview, upcoming:[{label,when,cents}]}
 * handlers: {onAssistant, onSettings, onReview, onSelectMovement(id)}
 */
export function renderInicio(d, hd = {}) {
  const pace = computePace(d);
  const hero = createHeroAmount({ cents: pace.remaining, label: 'Te quedan' });
  const progress = createProgressBar({ value: pace.spentRatio, marker: pace.planRatio, label: 'Gasto del mes frente al plan', valueText: `Gastado ${Math.round(pace.spentRatio * 100)}% del presupuesto; el plan de hoy es ${Math.round(pace.planRatio * 100)}%` });
  const MESES = monthName(d.month);
  const title = MESES[0].toUpperCase() + MESES.slice(1);

  const diffLine = pace.diffVsPlan >= 0
    ? h('p', { class: 'money--in' }, `Vas ${formatMXN(pace.diffVsPlan)} por debajo del plan`)
    : h('p', { class: 'tag' }, icon('alert', { size: 'sm' }), `Vas ${formatMXN(-pace.diffVsPlan)} por encima del plan`);

  const heroBtn = h('button', { class: 'hero-btn pressable', type: 'button', 'aria-label': 'Cifra principal. Toca para ver gastado o ingresos', 'data-mode': 'restante' }, hero.el);
  let mode = 0;
  const modes = [
    { label: 'Te quedan', cents: pace.remaining },
    { label: 'Gastado', cents: d.spentCents },
    { label: 'Ingresos del mes', cents: d.incomeInCents },
  ];
  heroBtn.addEventListener('click', () => { mode = (mode + 1) % modes.length; hero.setLabel(modes[mode].label); hero.set(modes[mode].cents); });

  const header = h('header', { class: 'sticky-head glass' },
    h('div', { class: 'home-head' },
      h('h1', { class: 't-title' }, title),
      h('div', { class: 'home-actions' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Asistente', onclick: () => hd.onAssistant && hd.onAssistant() }, icon('spark')),
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Ajustes', onclick: () => hd.onSettings && hd.onSettings() }, icon('settings')))));

  const rows = h('div', { class: 'mv-list' }, (d.todayRows || []).map((r) => createMovementRow({ ...r, onSelect: hd.onSelectMovement })));
  const today = h('section', { class: 'section', 'aria-labelledby': 'h-hoy' },
    h('div', { class: 'section-h' }, h('h2', { class: 't-label', id: 'h-hoy' }, 'Hoy'), h('span', { class: 'sub' }, signedMXN(d.todaySubtotalCents || 0, 'gasto'))), rows);

  const notice = (d.uncategorized && d.uncategorized.count) || d.toReview
    ? h('section', { class: 'section notice', 'aria-label': 'Pendientes de revisar' },
        d.uncategorized && d.uncategorized.count
          ? h('p', null, `${d.uncategorized.count} sin categoría · ${formatMXN(d.uncategorized.cents)}`) : null,
        d.toReview ? h('div', { class: 'notice-row' }, h('p', null, `${d.toReview} por revisar`),
          h('button', { class: 'link-btn', type: 'button', onclick: () => hd.onReview && hd.onReview() }, 'Revisar', icon('chevronRight', { size: 'sm' }))) : null)
    : null;

  const upcoming = (d.upcoming || []).length
    ? h('section', { class: 'section', 'aria-labelledby': 'h-prox' },
        h('div', { class: 'section-h' }, h('h2', { class: 't-label', id: 'h-prox' }, 'Próximos pagos')),
        h('ul', { class: 'mv-list' }, d.upcoming.map((u) => h('li', { class: 'mv' },
          h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, u.label), h('span', { class: 'mv-meta' }, u.when)),
          h('span', { class: 'mv-amt' }, signedMXN(u.cents, 'gasto'))))))
    : null;

  const el = h('div', { class: 'home' },
    header,
    heroBtn,
    h('p', { class: 'hero-sub' }, `de ${compactMXN(d.budgetCents)} · quedan ${pace.daysLeft} días`),
    progress.el,
    h('div', { class: 'progress-meta' }, h('span', null, `Gastaste ${compactMXN(d.spentCents)}`), h('span', null, `Plan hoy ${Math.round(pace.planRatio * 100)}%`)),
    h('div', { class: 'home-pace' },
      h('p', { class: 'home-pace-main' }, `Puedes gastar ≈ ${compactMXN(pace.dailyAllowed)} al día`),
      diffLine,
      h('p', { class: 't-small' }, `Han entrado ${compactMXN(d.incomeInCents)} de ~${compactMXN(d.incomeExpectedCents)}`),
      d.committedCents ? h('p', { class: 't-small' }, `Comprometido próximo: ${compactMXN(d.committedCents)}`) : null),
    today, notice, upcoming);
  return { el, hero, progress, pace };
}
