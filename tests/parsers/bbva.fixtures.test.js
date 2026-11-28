import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRaw } from '../../app/js/parsers/registry.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/bbva');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();

test('hay fixtures suficientes', () => assert.ok(files.length >= 20));

for (const f of files) {
  test(`fixture ${f}`, () => {
    const { raw, expected } = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const frozen = JSON.stringify(raw);
    const res = parseRaw(raw);
    assert.equal(JSON.stringify(raw), frozen, 'parseRaw no debe mutar el crudo');
    if (expected.candidate === null) {
      assert.equal(res.candidate, null);
      assert.equal(res.reason, expected.reason);
      return;
    }
    assert.ok(res.candidate, `se esperaba candidato (${res.reason})`);
    assert.equal(res.parserId, expected.parserId);
    for (const [k, v] of Object.entries(expected.candidate)) assert.deepEqual(res.candidate[k], v, `campo ${k}`);
    // Invariantes del contrato
    const c = res.candidate;
    assert.ok(Number.isSafeInteger(c.amountCents) && c.amountCents > 0);
    assert.equal(c.currency, 'MXN');
    assert.equal(c.bank, 'bbva');
    assert.ok(['in', 'out'].includes(c.direction));
    assert.ok(Number.isSafeInteger(c.occurredAt) && Number.isSafeInteger(c.capturedAt));
    assert.ok(c.confidence >= 0 && c.confidence <= 1);
    assert.ok(Array.isArray(c.fieldsMissing));
    if (c.accountLast4 !== null) assert.match(c.accountLast4, /^\d{4}$/);
    if (c.parserId === 'bbva.fallback') assert.ok(c.confidence <= 0.45);
  });
}
