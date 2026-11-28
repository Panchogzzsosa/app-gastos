import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeText, stripTrailer, parseMonth, localToEpoch, localParts, tzOffsetMs, inferYearDate,
  extractAccount, normalizeMerchant,
} from '../../app/js/parsers/normalizer.js';

const mx = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h + 6, mi);

test('normalizeText: NFKC, nbsp, espacios, ancho cero, controles', () => {
  assert.equal(normalizeText('  a b c \n\t d​ '), 'a b c d');
  assert.equal(normalizeText('＄100'), '$100');
  assert.equal(normalizeText(null), '');
  assert.equal(normalizeText(undefined), '');
});
test('stripTrailer', () => {
  const t = 'Tienes un cargo a tu cuenta *1428 de $1,500.00. Esta información te ayuda a x. Abre para más detalles. 23 de noviembre de 2026, 17:42 h';
  assert.equal(stripTrailer(t), 'Tienes un cargo a tu cuenta *1428 de $1,500.00. 23 de noviembre de 2026, 17:42 h');
  assert.equal(stripTrailer('sin sufijo'), 'sin sufijo');
  assert.equal(stripTrailer('A $1. Esta información te ayuda a x. 3 de enero de 2026, 1:00 h'), 'A $1. 3 de enero de 2026, 1:00 h');
});
test('meses completos, abreviados, sin acentos', () => {
  const names = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  names.forEach((n, i) => { assert.equal(parseMonth(n), i + 1); assert.equal(parseMonth(n.toUpperCase()), i + 1); });
  for (const [a, m] of [['ene', 1], ['feb', 2], ['mar', 3], ['abr', 4], ['may', 5], ['jun', 6], ['jul', 7], ['ago', 8], ['sep', 9], ['sept', 9], ['oct', 10], ['nov', 11], ['dic', 12], ['dic.', 12]]) assert.equal(parseMonth(a), m);
  assert.equal(parseMonth('Sábado'), null);
  assert.equal(parseMonth('constructor'), null);
});
test('fecha local México sin depender del TZ del sistema', () => {
  assert.equal(localToEpoch(2026, 11, 24, 10, 43), mx(2026, 11, 24, 10, 43));
  assert.equal(tzOffsetMs(mx(2026, 11, 24, 10, 43)), -6 * 3600_000);
  assert.deepEqual(localParts(mx(2026, 12, 31, 23, 59)), { year: 2026, month: 12, day: 31, hour: 23, minute: 59, second: 0 });
  assert.equal(localToEpoch(2026, 2, 31, 1, 1), null);
  assert.equal(localToEpoch(2026, 11, 24, 24, 0), null);
  assert.equal(localToEpoch(2026, 13, 1, 0, 0), null);
});
test('el desfase se calcula con la tz (horario de verano de otra zona)', () => {
  // Nueva York en julio es UTC-4; en enero UTC-5. Prueba que no se asume desfase fijo.
  assert.equal(localToEpoch(2026, 7, 1, 12, 0, 'America/New_York'), Date.UTC(2026, 6, 1, 16, 0));
  assert.equal(localToEpoch(2026, 1, 1, 12, 0, 'America/New_York'), Date.UTC(2026, 0, 1, 17, 0));
});
test('inferencia de año', () => {
  const near = inferYearDate({ day: 24, month: 11, hour: 10, minute: 43 }, mx(2026, 11, 24, 10, 45));
  assert.deepEqual(near, { occurredAt: mx(2026, 11, 24, 10, 43), dateConfidence: 'high' });
  // dic -> ene: procesado en enero
  assert.equal(inferYearDate({ day: 31, month: 12, hour: 23, minute: 58 }, mx(2027, 1, 2, 0, 10)).occurredAt, mx(2026, 12, 31, 23, 58));
  // reloj adelantado: aviso de 1-ene con post_time 31-dic
  assert.equal(inferYearDate({ day: 1, month: 1, hour: 0, minute: 1 }, mx(2026, 12, 31, 23, 59)).occurredAt, mx(2027, 1, 1, 0, 1));
  // > 7 días en el futuro: año anterior
  assert.equal(inferYearDate({ day: 10, month: 12, hour: 8, minute: 0 }, mx(2026, 11, 24, 10, 0)).occurredAt, mx(2025, 12, 10, 8, 0));
  // justo dentro de 7 días: se acepta el futuro cercano
  assert.equal(inferYearDate({ day: 1, month: 12, hour: 10, minute: 0 }, mx(2026, 11, 25, 10, 0)).occurredAt, mx(2026, 12, 1, 10, 0));
  // 29 de febrero solo en bisiesto
  assert.equal(inferYearDate({ day: 29, month: 2, hour: 12, minute: 0 }, mx(2028, 3, 1, 9, 0)).occurredAt, mx(2028, 2, 29, 12, 0));
  assert.equal(inferYearDate({ day: 29, month: 2, hour: 12, minute: 0 }, mx(2027, 3, 1, 9, 0)), null); // 2027 no es bisiesto
  assert.equal(inferYearDate({ day: 31, month: 4, hour: 12, minute: 0 }, mx(2027, 5, 1, 9, 0)), null);
  // fecha lejana al post_time: menor confianza
  assert.equal(inferYearDate({ day: 1, month: 11, hour: 8, minute: 0 }, mx(2026, 11, 24, 10, 0)).dateConfidence, 'medium');
});
test('extractAccount', () => {
  assert.deepEqual(extractAccount('cuenta *51428 de'), { accountLast4: '1428', accountHintRaw: '51428' });
  assert.deepEqual(extractAccount('cuenta *1428'), { accountLast4: '1428', accountHintRaw: '1428' });
  assert.deepEqual(extractAccount('cuenta *123'), { accountLast4: null, accountHintRaw: null });
  assert.deepEqual(extractAccount('sin cuenta'), { accountLast4: null, accountHintRaw: null });
});
test('normalizeMerchant', () => {
  const cases = {
    'EBANX 1*SHEIN1': 'SHEIN', 'MP*TIENDA': 'TIENDA', 'PAYPAL *SPOTIFY': 'SPOTIFY', 'CLIP MX*TACOS': 'TACOS',
    'STP*PAGOS': 'PAGOS', 'STP PAGOS': 'PAGOS', 'Café   Ñandú 12': 'CAFE NANDU 12', 'OXXO SUC#123': 'OXXO SUC',
    'MP*EBANX 2*FOO3': 'FOO', '  starbucks  ': 'STARBUCKS',
  };
  for (const [i, o] of Object.entries(cases)) assert.equal(normalizeMerchant(i), o, i);
  assert.equal(normalizeMerchant(''), null);
  assert.equal(normalizeMerchant(null), null);
  assert.equal(normalizeMerchant('MP*'), 'MP*'); // no deja el comercio vacío
});
