import test from 'node:test';
import assert from 'node:assert/strict';
import { splitMXN, signedMXN, compactMXN, sanitizeAmountText, groupAmountText, amountTextToCents, monthLabel, shiftMonth, compareMonth, interpolateCents } from '../../app/js/ui/format.js';

test('splitMXN divide entero y centavos, con signo U+2212', () => {
  assert.deepEqual(splitMXN(842050), { sign: '', int: '$8,420', dec: '.50' });
  assert.deepEqual(splitMXN(-18000), { sign: '−', int: '$180', dec: '.00' });
});
test('signedMXN: signo y no solo color', () => {
  assert.equal(signedMXN(8600, 'gasto'), '−$86.00');
  assert.equal(signedMXN(150000, 'ingreso'), '+$1,500.00');
});
test('compactMXN sin centavos', () => {
  assert.equal(compactMXN(2200000), '$22,000');
  assert.equal(compactMXN(-93500), '−$935');
});
test('sanitizeAmountText', () => {
  assert.equal(sanitizeAmountText('abc'), '');
  assert.equal(sanitizeAmountText('1,234.567'), '1234.56');
  assert.equal(sanitizeAmountText('1234.5'), '1234.5');
  assert.equal(sanitizeAmountText('007'), '7');
  assert.equal(sanitizeAmountText('.5'), '0.5');
  assert.equal(sanitizeAmountText('1.2.3'), '1.23');
  assert.equal(sanitizeAmountText('12345678901234'), '1234567890');
});
test('groupAmountText conserva el punto mientras se teclea', () => {
  assert.equal(groupAmountText('1234567'), '1,234,567');
  assert.equal(groupAmountText('1234.'), '1,234.');
  assert.equal(groupAmountText('1234.5'), '1,234.5');
});
test('amountTextToCents', () => {
  assert.equal(amountTextToCents(''), null);
  assert.equal(amountTextToCents('.'), null);
  assert.equal(amountTextToCents('12.'), 1200);
  assert.equal(amountTextToCents('0.29'), 29);
  assert.equal(amountTextToCents('1234.5'), 123450);
});
test('meses', () => {
  assert.equal(monthLabel(2026, 11), 'Noviembre 2026');
  assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
  assert.deepEqual(shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
  assert.ok(compareMonth({ year: 2026, month: 3 }, { year: 2026, month: 2 }) > 0);
});
test('interpolateCents entero y acotado', () => {
  assert.equal(interpolateCents(100, 200, 0), 100);
  assert.equal(interpolateCents(100, 200, 1), 200);
  assert.equal(interpolateCents(100, 201, 0.5), 151);
  assert.equal(interpolateCents(100, 200, 5), 200);
});
