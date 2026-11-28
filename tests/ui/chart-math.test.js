import test from 'node:test';
import assert from 'node:assert/strict';
import { niceMax, ratio, barGeometry, yFor, linePoints, pathD, areaD, staggerDelay } from '../../app/js/ui/chart-math.js';

test('niceMax', () => {
  assert.equal(niceMax(0), 1);
  assert.equal(niceMax(93), 100);
  assert.equal(niceMax(230), 250);
  assert.equal(niceMax(1700), 2000);
  assert.equal(niceMax(5), 5);
});
test('ratio acotado', () => {
  assert.equal(ratio(5, 10), 0.5);
  assert.equal(ratio(20, 10), 1);
  assert.equal(ratio(-1, 10), 0);
  assert.equal(ratio(1, 0), 0);
});
test('barGeometry: dentro del viewBox, base común y mínimo visible', () => {
  const g = barGeometry([0, 50, 100], { width: 100, height: 40, gap: 4, max: 100 });
  assert.equal(g.length, 3);
  for (const b of g) { assert.ok(b.x >= 0 && b.x + b.w <= 100.01); assert.equal(b.y + b.h, 40); }
  assert.equal(g[0].h, 0);
  assert.equal(g[2].h, 40);
  const tiny = barGeometry([1, 1000], { width: 50, height: 40, max: 1000 });
  assert.equal(tiny[0].h, 2);
  assert.deepEqual(barGeometry([], { width: 10, height: 10 }), []);
});
test('yFor', () => { assert.equal(yFor(50, { height: 80, max: 100 }), 40); });
test('linePoints y pathD', () => {
  const p = linePoints([0, 10, 5], { width: 100, height: 50, pad: 5 });
  assert.equal(p.length, 3);
  assert.equal(p[0].x, 5); assert.equal(p[2].x, 95);
  assert.equal(p[1].y, 5); assert.equal(p[0].y, 45);
  assert.equal(pathD(p), 'M5 45 L50 5 L95 25');
  assert.equal(areaD(p, 50), 'M5 45 L50 5 L95 25 L95 50 L5 50 Z');
  assert.equal(pathD([]), '');
  assert.equal(linePoints([3], { width: 100, height: 50 })[0].x, 50);
});
test('linePoints con valores iguales no divide por cero', () => {
  const p = linePoints([7, 7, 7], { width: 100, height: 50, pad: 5, min: 7 });
  assert.ok(p.every((q) => Number.isFinite(q.y)));
});
test('staggerDelay: 30ms por elemento, tope 400', () => {
  assert.equal(staggerDelay(0, 10), 0);
  assert.equal(staggerDelay(3, 10), 90);
  assert.equal(staggerDelay(50, 100), 400);
  assert.equal(staggerDelay(0, 1), 0);
});
