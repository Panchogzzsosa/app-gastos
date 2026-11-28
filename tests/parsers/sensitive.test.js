import test from 'node:test';
import assert from 'node:assert/strict';
import { isSensitive } from '../../app/js/parsers/sensitive.js';

const yes = [
  'Tu código de verificación es 483920',
  'CÓDIGO DE SEGURIDAD: 1234',
  'Tu código es 123456',
  'Usa el NIP 4821 para confirmar',
  'Tu clave dinámica es 889900',
  'Clave de acceso temporal',
  'Tu OTP: 553311',
  'Token de autorización 7788',
  'No compartas este mensaje con nadie',
  'Por tu seguridad, no lo compartas',
  'No se lo des a nadie',
  'Tu contraseña temporal es abc',
  'CVV 123',
  'Verificación en dos pasos',
];
const no = [
  'Compra con TDD en EBANX 1*SHEIN1 $184.71 24 noviembre 10:43h',
  'Tienes un cargo a tu cuenta *1428 de $1,500.00. Esta información te ayuda a mantener el control. Abre para más detalles. 23 de noviembre de 2026, 17:42 h',
  'Abono a tu cuenta *51428 de $500.00',
  'Pagaste a TIENDA con clave de rastreo ABC123', // SPEI: clave de rastreo no es secreta
  'Compra en PINTURAS DEL NORTE $200.00',          // "pin" solo como palabra completa
  'Compra en TOKENIZE SA',                         // idem
  '',
];
for (const t of yes) test(`sensible: ${t}`, () => assert.equal(isSensitive({ title: 'BBVA', text: t }), true));
for (const t of no) test(`normal: ${t.slice(0, 40)}`, () => assert.equal(isSensitive({ title: 'BBVA', text: t }), false));
test('revisa title, big_text y sub_text; acepta string; tolera basura', () => {
  assert.equal(isSensitive({ title: 'Tu NIP', text: 'x' }), true);
  assert.equal(isSensitive({ title: '', text: 'x', big_text: 'no compartas esto' }), true);
  assert.equal(isSensitive({ sub_text: 'token 123' }), true);
  assert.equal(isSensitive('Tu código de verificación'), true);
  assert.equal(isSensitive(null), false);
  assert.equal(isSensitive(42), false);
  assert.equal(isSensitive({}), false);
});
test('rápido con 4 KB', () => {
  const t0 = performance.now();
  isSensitive({ text: 'codigo '.repeat(600) });
  isSensitive({ text: 'clave '.repeat(700) + 'x' });
  assert.ok(performance.now() - t0 < 100);
});
