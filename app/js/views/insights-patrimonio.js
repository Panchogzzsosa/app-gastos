// Patrimonio neto: lo que tienes menos lo que debes, y cómo ha cambiado mes a mes.
import { h } from '../ui/dom.js';
import { createEmptyState } from '../ui/states.js';
import { createHeroAmount } from '../ui/hero-amount.js';
import { formatMXN } from '../core/money.js';
import { asyncView } from './kit.js';
import { createLineChart } from './insights-charts.js';
import { backLink, pageHead, section, stat, statRow, note, kvList, fmtDate, fmtDelta } from './insights-ui.js';

export function patrimonioView(app) {
  return {
    title: 'Patrimonio', tab: 'inicio',
    render() {
      const v = asyncView({
        load: () => app.insights.loadNetWorth({ now: app.now(), months: 12 }),
        build: (d) => {
          const root = h('div', null, backLink('#/inicio', 'Inicio'), pageHead('Patrimonio neto', 'Saldos de tus cuentas menos tarjetas y deudas.'));
          if (!d.accounts.length) { root.append(createEmptyState({ message: 'Agrega tus cuentas para calcular tu patrimonio.', actionLabel: 'Ver cuentas', onAction: () => app.go('#/cuentas') })); return root; }
          const hero = createHeroAmount({ cents: d.netCents, label: 'Patrimonio neto' });
          root.append(hero.el, statRow(stat({ label: 'Tienes', value: formatMXN(d.assetsCents), tone: 'ingreso' }), stat({ label: 'Debes', value: formatMXN(d.liabilitiesCents), hint: 'Tarjetas y deudas', tone: d.liabilitiesCents ? 'atencion' : undefined })));
          if (d.changeVsPrevMonthCents != null) root.append(h('p', { class: 't-small' }, `Cuentas y tarjetas frente al cierre del mes anterior: ${fmtDelta(d.changeVsPrevMonthCents)}.`));

          const pts = d.history;
          root.append(section('Evolución', `${pts.length} meses`,
            createLineChart({ series: [{ id: 'n', label: 'Cuentas y tarjetas', values: pts.map((p) => p.netCents) }], xFirst: pts[0].label, xLast: pts[pts.length - 1].label, title: 'Evolución de tus cuentas y tarjetas', summary: `De ${formatMXN(pts[0].netCents)} a ${formatMXN(pts[pts.length - 1].netCents)}.`, baseline: 'min',
              tableHeaders: ['Mes', 'Saldo neto'], tableRows: pts.map((p) => [p.label, formatMXN(p.netCents)]) }).el,
            note(d.historyNote)));

          root.append(section('Cuentas', String(d.accounts.length), h('ul', { class: 'mv-list' }, d.accounts.map((a) => h('li', { class: 'mv' },
            h('span', { class: 'mv-main' }, h('span', { class: 'mv-name' }, a.name),
              h('span', { class: 'mv-meta' }, h('span', null, a.kindLabel), a.last4 ? h('span', null, `· *${a.last4}`) : null,
                a.manual ? h('span', { class: 'tag tag--info' }, a.lastReconciledAt ? `Saldo manual · conciliado ${fmtDate(a.lastReconciledAt)}` : 'Saldo manual · sin conciliar') : null)),
            h('span', { class: 'mv-amt' }, formatMXN(a.balanceCents)))))));
          if (d.accounts.some((a) => a.manual && !a.lastReconciledAt)) root.append(note('Una cuenta con saldo manual aún no se concilia: su monto puede no coincidir con el banco. Concíliala desde su detalle en Cuentas.', { tone: 'atencion' }));

          const owed = d.debts.filter((x) => x.balanceCents > 0);
          if (owed.length) root.append(section('Deudas registradas', String(owed.length), kvList(owed.map((x) => [x.name, formatMXN(x.balanceCents), x.counted ? null : 'Ya incluida en su tarjeta'])), h('a', { class: 'link-btn', href: '#/deudas' }, 'Ver deudas')));
          return root;
        },
      });
      return { el: v.el, destroy: v.destroy };
    },
  };
}
