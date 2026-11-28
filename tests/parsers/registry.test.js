import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRaw, parsers } from '../../app/js/parsers/registry.js';
import { ALLOWED_PACKAGES } from '../../app/js/parsers/config.js';

const PT = Date.UTC(2026, 10, 24, 16, 45);
const mk = (o) => ({ id: 1, package: 'com.bancomer.mbanking', post_time: PT, title: '', text: '', big_text: null, sub_text: null, redacted: 0, ...o });

test('lista blanca en un solo lugar', () => assert.deepEqual([...ALLOWED_PACKAGES], ['com.bancomer.mbanking']));
test('el fallback es el último', () => assert.equal(parsers.at(-1).id, 'bbva.fallback'));
test('crudo inválido', () => {
  assert.equal(parseRaw(null).reason, 'invalid_raw');
  assert.equal(parseRaw({ package: 'com.bancomer.mbanking' }).reason, 'invalid_raw');
});
test('contenido vacío -> empty', () => assert.equal(parseRaw(mk({})).reason, 'empty'));
test('redacted tiene prioridad sobre el contenido', () =>
  assert.equal(parseRaw(mk({ title: 'x', text: 'Abono a tu cuenta *1428 de $5.00', redacted: 1 })).reason, 'redacted'));
test('parseRaw es puro: no usa Date.now ni new Date() sin argumento', () => {
  const realNow = Date.now;
  Date.now = () => { throw new Error('Date.now prohibido en parsers'); };
  try {
    const r = parseRaw(mk({ title: 'BBVA', text: 'Abono a tu cuenta *51428 de $500.00' }));
    assert.equal(r.candidate.occurredAt, PT);
  } finally { Date.now = realNow; }
});
test('no depende del TZ del sistema', () => {
  const raw = mk({ title: 'Compra con TDD', text: 'Compra con TDD en EBANX 1*SHEIN1 $184.71 24 noviembre 10:43h' });
  const prev = process.env.TZ;
  const out = [];
  try {
    for (const tz of ['UTC', 'Asia/Tokyo', 'America/New_York']) { process.env.TZ = tz; out.push(parseRaw(raw).candidate.occurredAt); }
  } finally { if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev; }
  assert.deepEqual(out, [Date.UTC(2026, 10, 24, 16, 43), Date.UTC(2026, 10, 24, 16, 43), Date.UTC(2026, 10, 24, 16, 43)]);
});
test('un parser que lanza excepción no tumba el registro', () => {
  const orig = parsers[0].parse;
  parsers[0].parse = () => { throw new Error('boom'); };
  try {
    const r = parseRaw(mk({ title: 'Compra con TDD', text: 'Compra con TDD en X $10.00 24 noviembre 10:43h' }));
    assert.equal(r.parserId, 'bbva.fallback'); // cae al fallback, con baja confianza
    assert.ok(r.candidate.confidence <= 0.45);
  } finally { parsers[0].parse = orig; }
});

// Resistencia a regex catastróficas con entradas de 4 KB
const big = 4096;
const attacks = {
  espacios: ' '.repeat(big),
  comas: '$' + '1,'.repeat(big / 2),
  digitos: '$' + '9'.repeat(big),
  merchant_largo: 'Compra con TDD en ' + 'A '.repeat(big / 2) + '$1.00 24 noviembre 10:43h',
  merchant_dolares: 'Compra con TDD en ' + '$1 '.repeat(big / 3),
  cargo_largo: 'Tienes un cargo a tu cuenta *1428 de $1.00. ' + 'Esta información te ayuda '.repeat(big / 26),
  fechas: 'Tienes un cargo a tu cuenta *1428 de $1.00. ' + '1 de enero de 2026, 1:1 h '.repeat(200),
  abono_largo: 'Abono a tu cuenta *' + '1'.repeat(big),
  asteriscos: '*'.repeat(big),
  ancho_cero: '​'.repeat(big) + 'cargo $5',
  fallback_montos: 'cargo ' + '$1 '.repeat(big / 3),
};
for (const [name, text] of Object.entries(attacks)) {
  test(`ReDoS 4KB: ${name}`, () => {
    const t0 = performance.now();
    for (const title of ['', 'BBVA']) parseRaw(mk({ title, text }));
    parseRaw(mk({ title: 'x', text: 'y', big_text: text }));
    const ms = performance.now() - t0;
    assert.ok(ms < 250, `${name} tardó ${ms.toFixed(0)} ms`);
  });
}
