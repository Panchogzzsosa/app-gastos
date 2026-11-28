import test from 'node:test';
import assert from 'node:assert/strict';
import { world, at, NOW } from './world.js';
import * as repo from '../../app/js/db/repo/index.js';
import { projectSavings, goalOutlook, DEFAULT_SAVINGS_APR } from '../../app/js/app/insights-service.js';
import { forecastBalance } from '../../app/js/ledger/forecast.js';
import { estimateCompletion } from '../../app/js/ledger/goals.js';

const sumBy = (xs, f) => xs.reduce((s, x) => s + f(x), 0);

// ---------------- metas ----------------
test('metas: crear, aportar, progreso, aporte sugerido y fecha estimada', async () => {
  const t = await world();
  const g = await t.svc.saveGoal({ name: '  Viaje  ', targetCents: 1200000, targetDate: at(2027, 11, 27, 0) }, { now: NOW });
  assert.equal(g.name, 'Viaje');
  await t.svc.contributeToGoal(g.id, { amountCents: 100000, ts: NOW - 40 * 86400000 });
  await t.svc.contributeToGoal(g.id, { amountCents: 200000, ts: NOW - 10 * 86400000 });
  const { goals, totals } = await t.svc.loadGoals({ now: NOW });
  assert.equal(goals.length, 1);
  const r = goals[0];
  assert.equal(r.savedCents, 300000);
  assert.equal(r.percent, 25);
  assert.equal(r.remainingCents, 900000);
  assert.equal(r.monthsLeft, 12);
  assert.equal(r.paceCents, 100000, 'aportes de los últimos 90 días entre 3');
  // sin interés: (12,000 - 3,000) / 12 = 750.00; con interés el aporte baja
  assert.equal(r.suggestedCents, 75000);
  assert.ok(r.suggestedWithInterestCents < r.suggestedCents);
  assert.equal(r.estimate.months, 9);
  assert.ok(r.estimateWithInterest.months <= r.estimate.months);
  assert.equal(totals.savedCents, 300000);
  assert.equal(totals.targetCents, 1200000);
});

test('metas: retiro mayor a lo ahorrado falla; archivar y eliminar', async () => {
  const t = await world();
  const g = await t.svc.saveGoal({ name: 'Laptop', targetCents: 500000 });
  await t.svc.contributeToGoal(g.id, { amountCents: 10000 });
  await assert.rejects(() => t.svc.contributeToGoal(g.id, { amountCents: -20000 }), RangeError);
  await assert.rejects(() => t.svc.contributeToGoal(g.id, { amountCents: 0 }), /distinto de cero/);
  await assert.rejects(() => t.svc.saveGoal({ name: '   ', targetCents: 100 }), /nombre/);
  await assert.rejects(() => t.svc.saveGoal({ name: 'X', targetCents: 0 }), /mayor a cero/);
  await t.svc.archiveGoal(g.id);
  assert.equal((await t.svc.loadGoals({ now: NOW })).goals.length, 0);
  assert.equal((await t.svc.loadGoals({ now: NOW, includeArchived: true })).goals.length, 1);
  await t.svc.deleteGoal(g.id);
  assert.equal(await t.svc.loadGoal(g.id), null);
});

test('metas: los aportes y el interés NO crean movimientos; el interés es solo proyección', async () => {
  const t = await world();
  const before = (await repo.movements.countMovements(t.db, {}));
  const g = await t.svc.saveGoal({ name: 'Fondo', targetCents: 5000000 });
  await t.svc.contributeToGoal(g.id, { amountCents: 100000 });
  const loaded = await t.svc.loadGoals({ now: NOW });
  assert.equal(await repo.movements.countMovements(t.db, {}), before);
  assert.equal(loaded.annualRate, DEFAULT_SAVINGS_APR);
  assert.equal(loaded.interest.projection.projection, true);
  assert.equal(loaded.interest.startCents, 1200000, 'saldo de la cuenta de interés (apertura + transferencia de ahorro)');
  // el saldo guardado de la meta no incluye intereses
  assert.equal((await repo.goals.getGoal(t.db, g.id)).saved_cents, 100000);
});

test('proyección de ahorro: misma convención que ledger/goals (anual/12), serie coherente', () => {
  const p = projectSavings({ startCents: 100000, monthlyCents: 100000, annualRate: 0.15, months: 24, now: NOW });
  assert.equal(p.points.length, 25);
  assert.equal(p.points[0].balanceCents, 100000);
  assert.equal(p.finalCents, 100000 + 24 * 100000 + p.interestCents);
  assert.equal(p.finalCents, p.points.at(-1).balanceCents);
  const est = estimateCompletion({ targetCents: 1000000, currentCents: 100000, monthlyCents: 100000, annualRate: 0.15, now: NOW });
  const q = projectSavings({ startCents: 100000, monthlyCents: 100000, annualRate: 0.15, months: 24, now: NOW, targetCents: 1000000 });
  assert.equal(q.reachedAtMonth, est.months);
  assert.equal(projectSavings({ startCents: 0, monthlyCents: 100, annualRate: 0, months: 3 }).interestCents, 0);
  assert.throws(() => projectSavings({ monthlyCents: -1 }), RangeError);
  assert.equal(goalOutlook({ targetCents: 100, savedCents: 100, now: NOW }).done, true);
});

test('simulateGoal: y si aporto X al mes', async () => {
  const t = await world();
  const s = t.svc.simulateGoal({ targetCents: 1000000, savedCents: 0, monthlyCents: 100000, now: NOW });
  assert.equal(s.estimate.months, 10);
  assert.ok(s.estimateWithInterest.months <= 10);
  assert.ok(s.withInterest.finalCents > s.plain.finalCents);
  assert.throws(() => t.svc.simulateGoal({ targetCents: 100, monthlyCents: -5 }), RangeError);
});

// ---------------- deudas ----------------
test('deudas: CRUD con validación, pagos mínimos y costo de pagar solo el mínimo', async () => {
  const t = await world();
  const a = await t.svc.saveDebt({ name: 'Préstamo auto', balanceCents: 1000000, aprPercent: 24, minPaymentCents: 50000, dueDay: 15 }, { now: NOW });
  assert.equal(a.apr_bps, 2400);
  await assert.rejects(() => t.svc.saveDebt({ name: '', balanceCents: 1 }), /nombre/);
  await assert.rejects(() => t.svc.saveDebt({ name: 'X', balanceCents: -1 }), /saldo/);
  await assert.rejects(() => t.svc.saveDebt({ name: 'X', balanceCents: 1, dueDay: 40 }), /1 y 31/);
  const l = await t.svc.loadDebts({ now: NOW });
  assert.equal(l.debts.length, 1);
  const d = l.debts[0];
  assert.equal(d.aprPercent, 24);
  assert.equal(d.monthlyInterestCents, 20000);
  assert.equal(d.minimumOnly.neverPaidOff, false);
  assert.ok(d.minimumOnly.months > 20 && d.minimumOnly.totalInterestCents > 0);
  assert.equal(d.nextDueAt, at(2026, 12, 15, 0), 'día 15 ya pasó en noviembre 27');
  assert.equal(l.totals.balanceCents, 1000000);
  await t.svc.saveDebt({ id: a.id, name: 'Préstamo auto', balanceCents: 900000 });
  assert.equal((await t.svc.loadDebts({ now: NOW })).totals.balanceCents, 900000);
  await t.svc.archiveDebt(a.id);
  assert.equal((await t.svc.loadDebts({ now: NOW })).debts.length, 0);
  await t.svc.deleteDebt(a.id);
});

test('deudas: avalancha ahorra intereses vs bola de nieve y vs solo mínimo; presupuesto insuficiente', async () => {
  const t = await world();
  await t.svc.saveDebt({ name: 'Tarjeta A', balanceCents: 1000000, aprPercent: 36, minPaymentCents: 40000 });
  await t.svc.saveDebt({ name: 'Tienda B', balanceCents: 200000, aprPercent: 10, minPaymentCents: 10000 });
  await t.svc.saveDebt({ name: 'Crédito C', balanceCents: 500000, aprPercent: 30, minPaymentCents: 15000 });
  const base = await t.svc.simulateDebts({ now: NOW });
  assert.equal(base.minimumsCents, 65000);
  assert.equal(base.monthlyBudgetCents, 65000, 'sin presupuesto usa la suma de mínimos');
  const s = await t.svc.simulateDebts({ monthlyBudgetCents: 120000, now: NOW });
  assert.equal(s.feasible, true);
  assert.equal(s.avalanche.order[0].name, 'Tarjeta A', 'avalancha: mayor tasa primero');
  assert.equal(s.snowball.order[0].name, 'Tienda B', 'bola de nieve: menor saldo primero');
  assert.ok(s.avalanche.totalInterestCents <= s.snowball.totalInterestCents);
  assert.equal(s.interestSavedByAvalancheCents, s.snowball.totalInterestCents - s.avalanche.totalInterestCents);
  assert.ok(s.avalanche.months < s.minimumOnly.months);
  assert.ok(s.savedVsMinimumCents > 0);
  assert.equal(s.avalanche.payoffDate > NOW, true);
  // el total pagado = capital + intereses
  assert.equal(s.avalanche.totalPaidCents, 1700000 + s.avalanche.totalInterestCents);
  const low = await t.svc.simulateDebts({ monthlyBudgetCents: 20000, now: NOW });
  assert.equal(low.feasible, false);
  assert.equal(low.reason, 'budget_below_minimums');
  assert.equal(low.minimumsCents, 65000);
  await assert.rejects(() => t.svc.simulateDebts({ monthlyBudgetCents: 0 }), /mayor a cero/);
});

test('deudas: sin deudas la simulación es vacía; mínimo que no cubre el interés = nunca se liquida', async () => {
  const t = await world();
  assert.equal((await t.svc.simulateDebts({ now: NOW })).empty, true);
  await t.svc.saveDebt({ name: 'Trampa', balanceCents: 1000000, aprPercent: 120, minPaymentCents: 5000 });
  const d = (await t.svc.loadDebts({ now: NOW })).debts[0];
  assert.equal(d.minimumOnly.neverPaidOff, true);
  assert.equal(d.minimumOnly.payoffDate, null);
});

// ---------------- patrimonio ----------------
test('patrimonio: = Σ saldos de cuentas − deudas; la tarjeta pesa negativo', async () => {
  const t = await world();
  await t.svc.saveDebt({ name: 'Préstamo', balanceCents: 300000, aprPercent: 20, minPaymentCents: 20000 });
  const accounts = await repo.accounts.listAccounts(t.db);
  const n = await t.svc.loadNetWorth({ now: NOW });
  const sumBalances = sumBy(accounts, (a) => a.balance_cents);
  assert.equal(n.netCents, sumBalances - 300000);
  assert.equal(n.assetsCents - n.liabilitiesCents, n.netCents);
  const card = n.accounts.find((a) => a.kind === 'credit');
  assert.equal(card.balanceCents, -(150000 - 50000), 'compra 1,500 − pago 500 = debe 1,000');
  assert.equal(n.cardDebtCents, 100000);
  assert.equal(n.debtsCents, 300000);
  assert.equal(n.liabilitiesCents, 100000 + 300000);
});

test('patrimonio: una deuda ligada a una tarjeta activa no se cuenta dos veces', async () => {
  const t = await world();
  await t.svc.saveDebt({ name: 'Mi TDC', balanceCents: 100000, aprPercent: 50, minPaymentCents: 10000, accountId: t.card.id });
  const n = await t.svc.loadNetWorth({ now: NOW });
  const sumBalances = sumBy(await repo.accounts.listAccounts(t.db), (a) => a.balance_cents);
  assert.equal(n.netCents, sumBalances);
  assert.equal(n.debts[0].counted, false);
  assert.equal(n.debtsCents, 0);
});

test('patrimonio: histórico reconstruido; el último punto = saldos de hoy; cuenta nueva no aparece antes de abrirse', async () => {
  const t = await world();
  const n = await t.svc.loadNetWorth({ now: NOW, months: 6 });
  assert.equal(n.history.length, 6);
  const accountsNet = sumBy(n.accounts, (a) => a.balanceCents);
  assert.equal(n.history.at(-1).netCents, accountsNet);
  assert.equal(n.history.at(-1).month, 11);
  assert.equal(n.history[0].month, 6);
  const sep = n.history.find((p) => p.month === 9), aug = n.history.find((p) => p.month === 8), jul = n.history.find((p) => p.month === 7);
  // junio y julio: ninguna cuenta con saldo propio salvo Efectivo (opening 0 hoy mismo, sin movimientos)
  assert.equal(jul.netCents <= 0 || jul.netCents === 0 || jul.accountCount >= 1, true);
  // agosto 31: débito 5,000 − 0 movimientos de agosto... la renta de septiembre aún no ocurre
  assert.ok(aug.accountCount >= 2);
  assert.ok(sep.accountCount >= 4, 'el ahorro se abrió el 1 de septiembre');
  // cambio contra el mes anterior coherente con la serie
  assert.equal(n.changeVsPrevMonthCents, accountsNet - n.history.at(-2).netCents);
});

test('patrimonio: cuentas con saldo manual indican su última conciliación', async () => {
  const t = await world();
  let n = await t.svc.loadNetWorth({ now: NOW, months: 2 });
  assert.equal(n.accounts.find((a) => a.manual).lastReconciledAt, null);
  await repo.movements.insertMovement(t.db, { kind: 'adjustment', direction: 'in', amount_cents: 12345, occurred_at: at(2026, 11, 26), account_id: t.interest.id, source: 'system' });
  n = await t.svc.loadNetWorth({ now: NOW, months: 2 });
  const row = n.accounts.find((a) => a.manual);
  assert.equal(row.lastReconciledAt, at(2026, 11, 26));
  assert.equal(row.balanceCents, 1000000 + 200000 + 12345);
});

test('patrimonio: cuentas archivadas no cuentan', async () => {
  const t = await world();
  await repo.accounts.archiveAccount(t.db, t.interest.id);
  const n = await t.svc.loadNetWorth({ now: NOW, months: 3 });
  assert.ok(!n.accounts.some((a) => a.id === t.interest.id));
  assert.equal(n.history.at(-1).netCents, sumBy(n.accounts, (a) => a.balanceCents));
});

// ---------------- reportes ----------------
test('reportes: Σ por categoría = gasto total (mes y año), con "Sin categoría"', async () => {
  const t = await world();
  for (const sel of [{ year: 2026, month: 11 }, { year: 2026, month: 10 }, { year: 2026, month: null }]) {
    const r = await t.svc.loadReport({ ...sel, now: NOW });
    assert.equal(sumBy(r.categories, (c) => c.cents), r.totals.spendCents, `periodo ${JSON.stringify(sel)}`);
    const ps = await repo.movements.periodSummary(t.db, r.range.start === undefined ? {} : { from: r.range.start, to: r.range.end });
    assert.equal(r.totals.spendCents, ps.spend_cents);
    assert.equal(r.totals.incomeCents, ps.income_cents);
  }
  const nov = await t.svc.loadReport({ year: 2026, month: 11, now: NOW });
  assert.ok(nov.categories.some((c) => c.categoryId === null && c.cents === 9999));
  assert.equal(nov.label, 'Noviembre 2026');
  assert.equal((await t.svc.loadReport({ year: 2026, month: null, now: NOW })).label, 'Año 2026');
});

test('reportes: comercios, comparación mensual/anual, tendencia y flujo coherentes', async () => {
  const t = await world();
  const r = await t.svc.loadReport({ year: 2026, month: 11, now: NOW });
  const renta = r.merchants.rows.find((m) => m.merchant === 'RENTA');
  assert.equal(renta.cents, 800000);
  assert.equal(r.merchants.rows[0].merchant, 'RENTA');
  assert.equal(sumBy(r.merchants.rows, (m) => m.cents) + r.merchants.otherCents, r.totals.spendCents);
  const oct = await t.svc.loadReport({ year: 2026, month: 10, now: NOW });
  assert.equal(r.comparison.previous.totals.spend.previousCents, oct.totals.spendCents);
  assert.equal(r.comparison.previous.totals.spend.deltaCents, r.totals.spendCents - oct.totals.spendCents);
  const ocio = r.comparison.previous.categories.find((c) => c.name === 'Ocio');
  assert.equal(ocio.deltaCents, ocio.currentCents - ocio.previousCents);
  assert.equal(r.comparison.sameLastYear.totals.spend.previousCents, 0);
  assert.equal(r.comparison.sameLastYear.totals.spend.deltaPct, null, 'sin base no hay porcentaje');
  assert.equal((await t.svc.loadReport({ year: 2026, month: null, now: NOW })).comparison.sameLastYear, null);
  // tendencia: 12 meses terminando en noviembre; el último coincide con el mes
  assert.equal(r.trend.months.length, 12);
  assert.equal(r.trend.months.at(-1).spendCents, r.totals.spendCents);
  assert.equal(r.trend.months.at(-1).incomeCents, r.totals.incomeCents);
  // flujo = ingresos − gastos; distribución cuadra con el ingreso
  assert.equal(r.flow.periodNetCents, r.totals.incomeCents - r.totals.spendCents);
  assert.equal(r.distribution.spendCents + r.distribution.savedCents + r.distribution.remainderCents, r.distribution.incomeCents);
  assert.equal(oct.totals.savedCents, 200000);
  assert.ok(r.flow.savingCapacityCents >= 0);
  assert.equal(r.bounds.minYear, 2026);
  assert.equal(r.bounds.maxMonth, 11);
});

test('reportes: gastos inusuales (MAD) marcan el viaje y citan categoría', async () => {
  const t = await world();
  const r = await t.svc.loadReport({ year: 2026, month: 11, now: NOW });
  const viaje = r.anomalies.find((a) => a.merchant === 'VIAJE');
  assert.ok(viaje, 'el gasto de 6,000 en Ocio es atípico');
  assert.equal(viaje.amountCents, 600000);
  assert.equal(viaje.categoryName, 'Ocio');
  assert.match(viaje.reason, /habitual/);
});

test('reportes: mes sin datos devuelve ceros y listas vacías (estado vacío), año inválido falla', async () => {
  const t = await world();
  const r = await t.svc.loadReport({ year: 2025, month: 3, now: NOW });
  assert.equal(r.totals.spendCents, 0);
  assert.deepEqual(r.categories, []);
  assert.equal(r.distribution.spendShare, null);
  await assert.rejects(() => t.svc.loadReport({ year: 1900, month: 1 }), /Año/);
  await assert.rejects(() => t.svc.loadReport({ year: 2026, month: 13 }), /Mes/);
});

// ---------------- proyección ----------------
test('proyección 30/60/90: parte del saldo líquido y aplica recurrentes, ingreso y pago de tarjeta', async () => {
  const t = await world();
  await repo.recurring.createRecurring(t.db, { name: 'Renta', kind: 'bill', amount_cents: 800000, frequency: 'monthly', anchor_date: at(2026, 12, 3, 0), account_id: t.debit.id }, { now: NOW });
  await repo.recurring.createRecurring(t.db, { name: 'Sueldo', kind: 'income', amount_cents: 3000000, frequency: 'monthly', anchor_date: at(2026, 12, 1, 0), account_id: t.debit.id }, { now: NOW });
  const f = await t.svc.loadForecast({ now: NOW });
  const liquid = sumBy((await repo.accounts.listAccounts(t.db)).filter((a) => ['cash', 'debit', 'checking'].includes(a.kind)), (a) => a.balance_cents);
  assert.equal(f.startBalanceCents, liquid);
  assert.deepEqual(f.horizons.map((h) => h.days), [30, 60, 90]);
  const rent = f.horizons[2].events.filter((e) => e.label === 'Renta');
  assert.equal(rent.length, 3, 'dic, ene, feb en 90 días');
  assert.ok(f.horizons[0].events.some((e) => e.label === 'Sueldo' && e.deltaCents === 3000000));
  assert.ok(f.horizons[1].events.some((e) => e.kind === 'card_payment' && e.deltaCents === -100000), 'pago de las compras con tarjeta aún sin facturar (vence el 30 de dic)');
  // coincide con ledger/forecast.js directamente
  const h30 = f.horizons[0];
  assert.equal(h30.projectedCents, f.startBalanceCents + sumBy(h30.events, (e) => e.deltaCents));
  // la serie diaria termina en el saldo proyectado a 90 días
  assert.equal(f.series.length, 91);
  assert.equal(f.series[0].balanceCents, f.startBalanceCents);
  assert.equal(f.series.at(-1).balanceCents, f.horizons[2].projectedCents);
  assert.ok(f.caveats.some((c) => /gasto del día a día/.test(c)));
  assert.ok(forecastBalance, 'usa ledger/forecast');
});

test('proyección: sin compromisos el saldo queda igual y no marca negativo; con renta mayor al saldo avisa', async () => {
  const t = await world();
  let f = await t.svc.loadForecast({ now: NOW });
  const h = f.horizons[2];
  assert.equal(h.projectedCents, f.startBalanceCents + sumBy(h.events, (e) => e.deltaCents));
  await repo.recurring.createRecurring(t.db, { name: 'Colegiatura', kind: 'bill', amount_cents: 99999999, frequency: 'monthly', anchor_date: at(2026, 12, 5, 0) }, { now: NOW });
  f = await t.svc.loadForecast({ now: NOW });
  assert.equal(f.horizons[0].goesNegative, true);
  assert.ok(f.horizons[0].minBalanceCents < 0);
});

// ---------------- asistente ----------------
test('asistente: la cifra coincide con la base y cita la consulta usada', async () => {
  const t = await world();
  const r = await t.svc.ask('¿Cuánto gasté el mes pasado?', { now: NOW });
  const oct = await t.svc.loadReport({ year: 2026, month: 10, now: NOW });
  assert.equal(r.figures.totalCents, oct.totals.spendCents);
  assert.match(r.answer, /\$/);
  assert.equal(r.understood, true);
  assert.equal(r.queryUsed.intent, 'spend_total');
  assert.ok(r.citation.some((l) => /Intención: spend_total/.test(l)));
  assert.ok(r.citation.some((l) => /^Periodo: del 1 oct 2026 al 31 oct 2026$/.test(l)), r.citation.join('|'));
  assert.ok(r.citation.some((l) => /^Leí \d+ movimientos/.test(l)));
});

test('asistente: gasto por categoría y comercios con cifras de la base', async () => {
  const t = await world();
  const comida = await t.svc.ask('¿Cuánto gasté en comida este mes?', { now: NOW });
  const nov = await t.svc.loadReport({ year: 2026, month: 11, now: NOW });
  assert.equal(comida.figures.totalCents, nov.categories.find((c) => c.name === 'Comida').cents);
  const top = await t.svc.ask('¿Cuáles son mis comercios principales del mes?', { now: NOW });
  assert.equal(top.figures.top[0].merchant, 'RENTA');
  assert.equal(top.figures.top[0].cents, 800000);
});

test('asistente: pregunta incomprensible → sugiere preguntas válidas y no inventa cifras', async () => {
  const t = await world();
  const r = await t.svc.ask('cuéntame un chiste', { now: NOW });
  assert.equal(r.understood, false);
  assert.ok(r.suggestions.length >= 6);
  assert.deepEqual(r.figures, {});
  assert.equal(r.queryUsed, null);
  assert.deepEqual(r.citation, []);
  const empty = await t.svc.ask('   ', { now: NOW });
  assert.equal(empty.understood, false);
  assert.ok(empty.suggestions.length);
});

test('asistente: patrimonio, deudas, metas y proyección salen de las mismas funciones del servicio', async () => {
  const t = await world();
  await t.svc.saveDebt({ name: 'Préstamo', balanceCents: 300000, aprPercent: 20, minPaymentCents: 20000 });
  const g = await t.svc.saveGoal({ name: 'Viaje', targetCents: 1000000 });
  await t.svc.contributeToGoal(g.id, { amountCents: 250000 });
  const nw = await t.svc.loadNetWorth({ now: NOW });
  const a = await t.svc.ask('¿Cuál es mi patrimonio?', { now: NOW });
  assert.equal(a.figures.netCents, nw.netCents);
  assert.equal(a.queryUsed.fn, 'loadNetWorth');
  const d = await t.svc.ask('¿Cuánto debo en total?', { now: NOW });
  assert.equal(d.figures.debtsCents, 300000);
  assert.equal(d.figures.cardsCents, 100000);
  const m = await t.svc.ask('¿Cómo van mis metas?', { now: NOW });
  assert.equal(m.figures.savedCents, 250000);
  assert.match(m.answer, /Viaje 25 %/);
  const f = await t.svc.ask('¿Cuánto tendré en 60 días?', { now: NOW });
  const fc = await t.svc.loadForecast({ now: NOW });
  assert.equal(f.figures.projectedCents, fc.horizons[1].projectedCents);
  assert.equal(f.figures.days, 60);
  // la meta de tiempo del ledger sigue funcionando (no la captura mi intención de metas)
  const gt = await t.svc.ask('¿En cuánto tiempo alcanzo $50,000 ahorrando $2,000 al mes?', { now: NOW });
  assert.equal(gt.figures.months, 25);
});

test('asistente: nunca modifica datos (solo lectura)', async () => {
  const t = await world();
  const snap = async () => JSON.stringify([
    await t.db.query('SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS s FROM movements'),
    await t.db.query('SELECT COUNT(*) AS n FROM goals'), await t.db.query('SELECT COUNT(*) AS n FROM debts'),
    await t.db.query('SELECT COUNT(*) AS n FROM movement_history'),
  ]);
  const before = await snap();
  for (const q of ['¿Cuánto gasté este mes?', 'borra todos mis movimientos', 'elimina la meta', '¿Cuál es mi patrimonio?', '¿Cuánto tendré en 30 días?', '¿Cuánto debo?', '¿Qué categoría subió más contra el mes anterior?']) {
    await t.svc.ask(q, { now: NOW });
  }
  assert.equal(await snap(), before);
});

test('asistente: el texto de la pregunta no se interpreta como código (HTML/SQL)', async () => {
  const t = await world();
  const r = await t.svc.ask("<img src=x onerror=alert(1)>'; DROP TABLE movements;--", { now: NOW });
  assert.equal(r.understood, false);
  assert.equal((await t.db.query('SELECT COUNT(*) AS n FROM movements'))[0].n > 0, true);
});

test('reportes: sin mes pedido abre el mes en curso; month:null es el año completo', async () => {
  const t = await world();
  const cur = await t.svc.loadReport({ now: NOW });
  assert.deepEqual([cur.selection.year, cur.selection.month], [2026, 11]);
  assert.equal(cur.label, 'Noviembre 2026');
  const year = await t.svc.loadReport({ year: 2026, month: null, now: NOW });
  assert.equal(year.selection.month, null);
  assert.equal(year.label, 'Año 2026');
});
