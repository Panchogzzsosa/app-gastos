import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHash, matchRoute, resolveRoute, transitionKind, buildTitle } from '../../app/js/ui/route-logic.js';

test('parseHash', () => {
  assert.deepEqual(parseHash('#/movimientos/12?q=oxxo&x=a%20b'), { path: '/movimientos/12', segments: ['movimientos', '12'], query: { q: 'oxxo', x: 'a b' } });
  assert.deepEqual(parseHash('').segments, []);
  assert.equal(parseHash('inicio').path, '/inicio');
  assert.equal(parseHash('#/a%E0%A4%A').path, '/a%E0%A4%A');   // % mal formado no revienta
});
test('matchRoute', () => {
  assert.deepEqual(matchRoute('/movimientos/:id', ['movimientos', '9']), { id: '9' });
  assert.equal(matchRoute('/movimientos/:id', ['movimientos']), null);
  assert.equal(matchRoute('/inicio', ['presupuestos']), null);
  assert.deepEqual(matchRoute('/inicio', ['inicio']), {});
});
test('resolveRoute elige la primera coincidencia', () => {
  const routes = { '/inicio': { t: 1 }, '/mov/:id': { t: 2 } };
  assert.equal(resolveRoute(routes, '#/mov/5').params.id, '5');
  assert.equal(resolveRoute(routes, '#/nada'), null);
});
test('transitionKind', () => {
  assert.equal(transitionKind(null, ['inicio']), 'none');
  assert.equal(transitionKind(['inicio'], ['movimientos']), 'fade');
  assert.equal(transitionKind(['movimientos'], ['movimientos', '3']), 'child');
  assert.equal(transitionKind(['movimientos', '3'], ['movimientos']), 'child-back');
  assert.equal(transitionKind(['inicio'], ['ajustes', 'captura']), 'child');
});
test('buildTitle', () => {
  assert.equal(buildTitle('Inicio'), 'Inicio · Gastos');
  assert.equal(buildTitle('', 'X'), 'X');
});
