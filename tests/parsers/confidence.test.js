import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreConfidence, classifyConfidence, THRESHOLD_CONFIRMED, THRESHOLD_PENDING } from '../../app/js/parsers/confidence.js';

test('umbrales exportados', () => {
  assert.equal(THRESHOLD_CONFIRMED, 0.8);
  assert.equal(THRESHOLD_PENDING, 0.5);
});
test('puntaje por componentes', () => {
  const ok = { patternMatched: true, amountOk: true };
  assert.equal(scoreConfidence(ok), 0.65);
  assert.equal(scoreConfidence({ ...ok, dateConfidence: 'high' }), 0.75);
  assert.equal(scoreConfidence({ ...ok, dateConfidence: 'medium' }), 0.7);
  assert.equal(scoreConfidence({ ...ok, dateConfidence: 'high', merchantPresent: true }), 0.85);
  assert.equal(scoreConfidence({ ...ok, dateConfidence: 'high', accountMapped: true }), 0.85);
  assert.equal(scoreConfidence({ ...ok, dateFromPostTime: true, dateConfidence: 'medium' }), 0.55);
  assert.equal(scoreConfidence({ ...ok, ruleMatched: true }), 0.7);
  assert.equal(scoreConfidence({ ...ok, kindAmbiguous: true }), 0.45);
  assert.equal(scoreConfidence({ ...ok, genericAmountOnly: true }), 0.35);
  assert.equal(scoreConfidence({ patternMatched: false, amountOk: true }), 0.15);
});
test('tope y límites', () => {
  const all = { patternMatched: true, amountOk: true, accountMapped: true, dateConfidence: 'high', merchantPresent: true, ruleMatched: true };
  assert.equal(scoreConfidence(all), 1);
  assert.equal(scoreConfidence({ ...all, cap: 0.45 }), 0.45);
  assert.equal(scoreConfidence({ patternMatched: false, genericAmountOnly: true }), 0);
  assert.equal(scoreConfidence(), 0.5);
});
test('sin errores de coma flotante', () => {
  const v = scoreConfidence({ patternMatched: true, amountOk: true, dateConfidence: 'medium', merchantPresent: true, ruleMatched: true });
  assert.equal(v, 0.85);
});
test('classifyConfidence', () => {
  assert.equal(classifyConfidence(0.8), 'confirmed');
  assert.equal(classifyConfidence(0.85), 'confirmed');
  assert.equal(classifyConfidence(0.79), 'pending');
  assert.equal(classifyConfidence(0.5), 'pending');
  assert.equal(classifyConfidence(0.49), 'review');
  assert.equal(classifyConfidence(0.45), 'review');
});
