import test from 'node:test';
import assert from 'node:assert/strict';
import { nextFocusIndex } from '../../app/js/ui/a11y.js';
import { shouldDismissDrag } from '../../app/js/ui/sheet.js';
import { clamp01, progressTone } from '../../app/js/ui/progress.js';
import { computePace } from '../../app/js/ui/inicio-screen.js';
import { catClass } from '../../app/js/ui/dom.js';

test('nextFocusIndex envuelve en ambos sentidos', () => {
  assert.equal(nextFocusIndex(3, 2, false), 0);
  assert.equal(nextFocusIndex(3, 0, true), 2);
  assert.equal(nextFocusIndex(3, 1, false), 2);
  assert.equal(nextFocusIndex(3, -1, false), 0);
  assert.equal(nextFocusIndex(3, -1, true), 2);
  assert.equal(nextFocusIndex(0, 0, false), -1);
});
test('shouldDismissDrag', () => {
  assert.equal(shouldDismissDrag(10, 400, 0), false);
  assert.equal(shouldDismissDrag(150, 400, 0), true);
  assert.equal(shouldDismissDrag(40, 400, 1), true);
  assert.equal(shouldDismissDrag(10, 0, 5), false);
});
test('progreso', () => {
  assert.equal(clamp01(2), 1); assert.equal(clamp01(-1), 0); assert.equal(clamp01(NaN), 0);
  assert.equal(progressTone(1.2, 0.5), 'alerta');
  assert.equal(progressTone(0.7, 0.5), 'atencion');
  assert.equal(progressTone(0.4, 0.5), 'neutro');
});
test('computePace: wireframe A', () => {
  const p = computePace({ budgetCents: 2200000, spentCents: 1358000, daysTotal: 30, dayOfMonth: 22 });
  assert.equal(p.remaining, 842000);
  assert.equal(p.daysLeft, 9);
  assert.equal(p.dailyAllowed, Math.floor(842000 / 9));
  assert.equal(p.plannedSpent, Math.round(2200000 * 22 / 30));
  assert.ok(Number.isInteger(p.dailyAllowed) && Number.isInteger(p.plannedSpent));
  assert.equal(p.tone, 'neutro');
});
test('computePace: sin saldo no promete gasto diario y descuenta comprometido', () => {
  assert.equal(computePace({ budgetCents: 1000, spentCents: 1500, daysTotal: 30, dayOfMonth: 5 }).dailyAllowed, 0);
  assert.equal(computePace({ budgetCents: 100000, spentCents: 0, daysTotal: 30, dayOfMonth: 1, committedCents: 70000 }).dailyAllowed, 1000);
  assert.equal(computePace({ budgetCents: 100, spentCents: 0, daysTotal: 30, dayOfMonth: 30 }).daysLeft, 1);
});
test('catClass cicla 1..8', () => {
  assert.equal(catClass(1), 'cat-c1'); assert.equal(catClass(8), 'cat-c8'); assert.equal(catClass(9), 'cat-c1'); assert.equal(catClass(undefined), 'cat-c8');
});
