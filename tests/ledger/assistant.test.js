import test from 'node:test';
import assert from 'node:assert/strict';
import { answerQuestion, parseRange } from '../../app/js/ledger/assistant.js';
import { at, mv, resetSeq } from './helpers/factory.js';

const NOW = at(2026, 11, 18, 10); // miércoles
const categories = [{ id: 1, name: 'Comida', kind: 'expense' }, { id: 2, name: 'Transporte', kind: 'expense' }, { id: 3, name: 'Restaurantes', kind: 'expense', parent_id: 1 }, { id: 9, name: 'Sueldo', kind: 'income' }];
function env(movs, settings = { capCents: 2000000 }) {
  const seen = [];
  return { seen, now: NOW, providers: { categories: () => categories, settings: () => settings, commitments: () => [],
    movements: async (r) => { seen.push(r); return movs.filter((m) => m.occurred_at >= r.start && m.occurred_at < r.end); } } };
}
const data = () => { resetSeq(); return [
  mv({ category_id: 1, amount_cents: 40000, merchant_norm: 'OXXO', occurred_at: at(2026, 11, 3) }), mv({ category_id: 3, amount_cents: 60000, merchant_norm: 'SUSHI', occurred_at: at(2026, 11, 4) }),
  mv({ category_id: 2, amount_cents: 15000, merchant_norm: 'UBER', occurred_at: at(2026, 11, 5) }), mv({ category_id: 2, amount_cents: 20000, merchant_norm: 'UBER', occurred_at: at(2026, 11, 16) }),
  mv({ category_id: 1, amount_cents: 90000, merchant_norm: 'OXXO', occurred_at: at(2026, 10, 3) }), mv({ category_id: 2, amount_cents: 5000, occurred_at: at(2026, 10, 4) }),
]; };

test('cuánto gasté en <categoría> este mes (incluye subcategorías) y cita la consulta', async () => {
  const r = await answerQuestion('¿Cuánto gasté en comida este mes?', env(data()));
  assert.equal(r.figures.totalCents, 100000);
  assert.match(r.answer, /1,000\.00/);
  assert.equal(r.queryUsed.intent, 'spend_category'); assert.equal(r.queryUsed.fn, 'spendByCategory');
});
test('rangos: mes pasado, hoy, total sin categoría', async () => {
  assert.equal((await answerQuestion('cuanto gaste el mes pasado', env(data()))).figures.totalCents, 95000);
  assert.equal((await answerQuestion('cuanto gaste en transporte el mes pasado', env(data()))).figures.totalCents, 5000);
  assert.equal((await answerQuestion('cuánto gasté este mes', env(data()))).figures.totalCents, 135000);
  const r = parseRange('en octubre', NOW);
  assert.equal(r.start, at(2026, 10, 1, 0));
});
test('categoría inexistente: lo dice y lista las válidas, sin inventar cifras', async () => {
  const r = await answerQuestion('cuánto gasté en mascotas este mes', env(data()));
  assert.deepEqual(r.figures, {}); assert.match(r.answer, /No encontré la categoría/); assert.match(r.answer, /Comida/);
});
test('cuánto puedo gastar esta semana usa computeHomeSummary', async () => {
  const r = await answerQuestion('¿Cuánto puedo gastar esta semana?', env(data()));
  const gastado = 135000;
  assert.equal(r.figures.gastadoCents, gastado);
  assert.equal(r.figures.quedaCents, 2000000 - gastado);
  assert.equal(r.figures.diasSemana, 5); // mié..dom
  assert.equal(r.figures.disponibleSemanaCents, Math.floor((2000000 - gastado) / 13) * 5);
  assert.equal(r.queryUsed.fn, 'computeHomeSummary');
  const sinTope = await answerQuestion('cuanto puedo gastar esta semana', env(data(), {}));
  assert.match(sinTope.answer, /tope/);
});
test('categoría que más subió vs mes anterior (mismos días)', async () => {
  const r = await answerQuestion('¿Qué categoría subió más que el mes anterior?', env(data()));
  assert.equal(r.figures.categoryId, 3);
  assert.equal(r.figures.deltaCents, 60000);
});
test('meta: en cuánto tiempo alcanzo $X ahorrando $Y al mes', async () => {
  const r = await answerQuestion('¿En cuánto tiempo alcanzo $50,000 ahorrando $2,000 al mes?', env([]));
  assert.equal(r.figures.months, 25); assert.match(r.answer, /2 años y 1 mes/);
  assert.equal((await answerQuestion('en cuanto alcanzo una meta ahorrando', env([]))).figures.months, undefined);
});
test('top comercios del mes', async () => {
  const r = await answerQuestion('top comercios del mes', env(data()));
  assert.deepEqual(r.figures.top.map((x) => x.merchant), ['SUSHI', 'OXXO', 'UBER']);
  assert.equal(r.figures.top[2].cents, 35000);
});
test('pregunta no entendida: lo dice y sugiere preguntas válidas', async () => {
  for (const q of ['cuál es el sentido de la vida', '', 'hola']) {
    const r = await answerQuestion(q, env([]));
    assert.equal(r.queryUsed, null); assert.deepEqual(r.figures, {}); assert.ok(r.suggestions.length >= 5); assert.match(r.answer, /No entendí/);
  }
});
