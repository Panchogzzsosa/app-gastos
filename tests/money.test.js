import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAmountToCents, formatMXN, allocate } from '../app/js/core/money.js';

test('parsea montos con comas y centavos', () => {
  assert.equal(parseAmountToCents('$1,500.00'), 150000);
  assert.equal(parseAmountToCents('$184.71'), 18471);
  assert.equal(parseAmountToCents('500'), 50000);
  assert.equal(parseAmountToCents('$0.5'), 50);
  assert.equal(parseAmountToCents('$1,234,567.89'), 123456789);
});
test('rechaza montos inválidos', () => {
  for (const bad of ['', 'abc', '$1.234,56', '1,50', '$-5']) assert.throws(() => parseAmountToCents(bad));
});
test('formatea MXN', () => {
  assert.match(formatMXN(18471), /184\.71/);
  assert.match(formatMXN(-150000), /^-.*1,500\.00/);
});
test('allocate: la suma siempre es exacta y es determinista', () => {
  assert.deepEqual(allocate(100, [1, 1, 1]), [34, 33, 33]);
  for (const [t, w] of [[1000, [1, 2, 3]], [1, [1, 1]], [99999, [7, 3, 11, 5]]])
    assert.equal(allocate(t, w).reduce((a, b) => a + b, 0), t);
});
