import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, expense, at } from './helpers.js';
import { dayKey } from '../../app/js/app/lib.js';

const netflix = (db, over = {}) => expense(db, { amount_cents: 19900, merchant_norm: 'NETFLIX', category_id: 7, ...over });
async function seedNetflix(db, lastCents = 19900) {
  for (const m of [6, 7, 8, 9, 10]) await netflix(db, { occurred_at: at(2026, m, 5) });
  await netflix(db, { occurred_at: at(2026, 11, 5), amount_cents: lastCents });
}

test('detección: sugiere recurrentes de los últimos 6 meses y NO crea nada sin confirmar', async () => {
  const { db, plan, repo } = await setup();
  await seedNetflix(db);
  await expense(db, { amount_cents: 8500, merchant_norm: 'OXXO', occurred_at: at(2026, 11, 9) }); // un solo gasto: no es recurrente
  const found = await plan.detectSuggestions();
  assert.equal(found.length, 1);
  const [sg] = found;
  assert.equal(sg.name, 'Netflix');
  assert.equal(sg.frequency, 'monthly');
  assert.equal(sg.amountCents, 19900);
  assert.equal(sg.occurrences, 6);
  assert.equal(sg.nextAtText, '2026-12-05');
  // detectar, listar y cargar vistas no escribe en la tabla
  await plan.loadRecurring();
  assert.equal((await repo.recurring.listRecurring(db, { activeOnly: false })).length, 0);
  const d = await plan.loadRecurring();
  assert.equal(d.suggestions.length, 1);
  assert.equal(d.totals.count, 0);
});

test('detección: confirmar crea el recurrente (source detected) y deja de sugerirse; descartar también', async () => {
  const { db, plan, repo } = await setup();
  await seedNetflix(db);
  for (const m of [6, 7, 8, 9, 10, 11]) await expense(db, { amount_cents: 12900, merchant_norm: 'SPOTIFY', occurred_at: at(2026, m, 14) });
  assert.equal((await plan.detectSuggestions()).length, 2);
  const [first] = (await plan.detectSuggestions()).filter((s) => s.merchantNorm === 'NETFLIX');
  const item = await plan.confirmSuggestion({
    name: 'Netflix HD', kind: 'subscription', amountCents: first.amountCents, amountKind: 'fixed', frequency: first.frequency,
    firstDate: first.nextAtText, merchantNorm: first.merchantNorm,
  });
  assert.equal(item.nextDueText, '2026-12-05');
  const rows = await repo.recurring.listRecurring(db, { activeOnly: false });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'detected');
  assert.equal(rows[0].merchant_norm, 'NETFLIX');
  assert.deepEqual((await plan.detectSuggestions()).map((s) => s.merchantNorm), ['SPOTIFY']);
  await plan.dismissSuggestion('SPOTIFY');
  assert.deepEqual(await plan.detectSuggestions(), []);
  assert.equal((await repo.recurring.listRecurring(db, { activeOnly: false })).length, 1, 'descartar no crea nada');
});

test('recurrentes: totales mensual/anual, próximo cobro, marcar cobrado, pausar y eliminar', async () => {
  const { db, plan, repo } = await setup();
  const a = await plan.saveRecurring({ name: 'Netflix', amountCents: 19900, frequency: 'monthly', firstDate: '2026-12-05' });
  await plan.saveRecurring({ name: 'Seguro auto', kind: 'bill', amountCents: 1200000, frequency: 'yearly', firstDate: '2027-03-01' });
  await plan.saveRecurring({ name: 'Gym', amountCents: 10000, frequency: 'weekly', firstDate: '2026-11-30' });
  await plan.saveRecurring({ name: 'Sueldo', kind: 'income', amountCents: 2500000, frequency: 'biweekly', firstDate: '2026-11-30' });
  const d = await plan.loadRecurring();
  assert.equal(d.items.length, 3);
  assert.equal(d.income.length, 1);
  assert.equal(d.totals.monthlyCents, 19900 + 100000 + Math.round((10000 * 52) / 12));
  assert.equal(d.totals.annualCents, 19900 * 12 + 1200000 + 10000 * 52);
  assert.equal(d.totals.count, 3, 'el ingreso no suma a los gastos');
  assert.equal(d.next.name, 'Gym');
  assert.equal(d.next.daysToDue, 3);

  const charged = await plan.markCharged(a.id);
  assert.equal(charged.nextDueText, '2027-01-05');
  const paused = await plan.setRecurringActive(a.id, false);
  assert.equal(paused.active, false);
  let d2 = await plan.loadRecurring();
  assert.deepEqual(d2.paused.map((x) => x.name), ['Netflix']);
  assert.equal(d2.totals.count, 2);
  await plan.deleteRecurring(a.id);
  d2 = await plan.loadRecurring();
  assert.equal(d2.paused.length, 0);
  assert.equal((await repo.recurring.listRecurring(db, { activeOnly: false })).length, 3);
});

test('recurrentes: editar mueve el próximo cobro y valida datos', async () => {
  const { plan } = await setup();
  const r = await plan.saveRecurring({ name: 'Renta', kind: 'bill', amountCents: 800000, frequency: 'monthly', firstDate: '2026-12-01' });
  const e = await plan.saveRecurring({ id: r.id, name: 'Renta depa', kind: 'bill', amountCents: 850000, amountKind: 'estimated', frequency: 'monthly', firstDate: '2026-11-15' });
  assert.equal(e.name, 'Renta depa');
  assert.equal(e.amountCents, 850000);
  assert.equal(e.estimated, true);
  assert.equal(e.nextDueText, '2026-12-15', 'fecha pasada: pasa al siguiente periodo');
  const base = { name: 'X', amountCents: 100, frequency: 'monthly', firstDate: '2026-12-01' };
  await assert.rejects(plan.saveRecurring({ ...base, name: '  ' }), /nombre/);
  await assert.rejects(plan.saveRecurring({ ...base, amountCents: 0 }), RangeError);
  await assert.rejects(plan.saveRecurring({ ...base, amountCents: null }), RangeError);
  await assert.rejects(plan.saveRecurring({ ...base, frequency: 'daily' }), RangeError);
  await assert.rejects(plan.saveRecurring({ ...base, firstDate: '2026-02-30' }), /fecha/);
  await assert.rejects(plan.saveRecurring({ ...base, firstDate: '' }), /fecha/);
});

test('recurrentes: cambio de importe contra el último cargo y aceptarlo', async () => {
  const { db, plan } = await setup();
  await seedNetflix(db, 21900);
  const r = await plan.saveRecurring({ name: 'Netflix', amountCents: 19900, frequency: 'monthly', firstDate: '2026-12-05', merchantNorm: 'NETFLIX' });
  assert.deepEqual(r.change && [r.change.lastCents, r.change.deltaCents], [21900, 2000]);
  assert.equal((await plan.loadRecurring()).changes.length, 1);
  const upd = await plan.applyLastCharge(r.id);
  assert.equal(upd.amountCents, 21900);
  assert.equal(upd.change, null);
  // importe aproximado: no se marca como cambio
  const e = await plan.saveRecurring({ id: r.id, name: 'Netflix', amountCents: 19900, amountKind: 'estimated', frequency: 'monthly', firstDate: '2026-12-05' });
  assert.equal(e.change, null);
  assert.equal(dayKey(e.lastCharge.at), '2026-11-05');
});
