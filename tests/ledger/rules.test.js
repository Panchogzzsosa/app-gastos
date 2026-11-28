import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRule, matchesRule, normalizeMerchant, revertPatch, selectRule, suggestRules } from '../../app/js/ledger/rules.js';

test('normalización de comercio', () => {
  assert.equal(normalizeMerchant('EBANX 1*SHEIN1'), 'SHEIN');
  assert.equal(normalizeMerchant('MP*Café   Ñandú'), 'CAFE NANDU');
  assert.equal(normalizeMerchant('PAYPAL *SPOTIFY'), 'SPOTIFY');
  assert.equal(normalizeMerchant('CLIP MX*TACOS EL GÜERO'), 'TACOS EL GUERO');
  assert.equal(normalizeMerchant('OXXO 1234'), 'OXXO');
  assert.equal(normalizeMerchant('STPLUS'), 'STPLUS');
  assert.equal(normalizeMerchant('   '), null); assert.equal(normalizeMerchant(null), null);
});
test('matching: claves AND, vacío no coincide, regex inválida no revienta', () => {
  const ctx = { bank: 'bbva', merchantRaw: 'EBANX 1*SHEIN1', amountCents: 50000, kind: 'expense', noticeKind: 'CARGO_TARJETA' };
  assert.ok(matchesRule({ merchantEquals: 'shein' }, ctx));
  assert.ok(matchesRule({ merchantContains: 'she', amountMin: 40000, amountMax: 60000, kind: 'CARGO_TARJETA' }, ctx));
  assert.ok(!matchesRule({ merchantContains: 'she', amountEquals: 1 }, ctx));
  assert.ok(!matchesRule({}, ctx));
  assert.ok(!matchesRule({ merchantRegex: '(' }, ctx));
  assert.ok(matchesRule({ merchantRegex: '^ebanx' }, ctx));
});
test('prioridad primero, luego especificidad, luego id', () => {
  const ctx = { merchantRaw: 'OXXO', amountCents: 100 };
  const r = (id, priority, match, cat) => ({ id, priority, enabled: 1, match_json: JSON.stringify(match), action_json: JSON.stringify({ setCategoryId: cat }) });
  assert.equal(selectRule([r(1, 100, { merchantEquals: 'OXXO' }, 1), r(2, 100, { merchantEquals: 'OXXO', amountMax: 500 }, 2)], ctx).rule.id, 2);
  assert.equal(selectRule([r(1, 200, { merchantEquals: 'OXXO' }, 1), r(2, 100, { merchantEquals: 'OXXO', amountMax: 500 }, 2)], ctx).rule.id, 1);
  assert.equal(selectRule([{ ...r(1, 100, { merchantEquals: 'OXXO' }, 1), enabled: 0 }], ctx), null);
});
test('aplicación con historial, explicable y reversible', () => {
  const rule = { id: 7, match_json: '{"merchantEquals":"OXXO"}', action_json: '{"setCategoryId":5,"setIsSaving":false}' };
  const cur = { category_id: 2, is_saving: 0 };
  const a = applyRule(rule, cur);
  assert.deepEqual(a.patch, { category_id: 5 });
  assert.deepEqual(a.history, [{ field: 'category_id', old_value: '2', new_value: '5', actor: 'rule' }]);
  assert.equal(a.explanation, 'clasificado por regla #7');
  assert.deepEqual(revertPatch(a.history), { category_id: 2 });
  assert.equal(applyRule({ id: 1, match_json: '{}', action_json: '{"ignore":true}' }, cur).ignore, true);
});
test('sugiere regla tras 2 correcciones iguales; no con 1 ni si ya existe', () => {
  const cor = (ts, cat, m = 'UBER') => ({ merchant_norm: m, category_id: cat, ts });
  assert.equal(suggestRules({ corrections: [cor(1, 3)] }).length, 0);
  const s = suggestRules({ corrections: [cor(1, 3), cor(2, 3)] });
  assert.equal(s.length, 1); assert.deepEqual(s[0].action, { setCategoryId: 3 }); assert.deepEqual(s[0].match, { merchantEquals: 'UBER' });
  assert.equal(suggestRules({ corrections: [cor(1, 3), cor(2, 3), cor(3, 4)] }).length, 0);
  assert.equal(suggestRules({ corrections: [cor(1, 3), cor(2, 3)], rules: [{ match_json: '{"merchantEquals":"uber"}', action_json: '{"setCategoryId":3}' }] }).length, 0);
});
