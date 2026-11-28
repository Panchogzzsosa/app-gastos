import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const APP = new URL('../../app/', import.meta.url).pathname;
const files = [
  join(APP, 'js/app/plan-service.js'),
  ...readdirSync(join(APP, 'js/views')).filter((n) => /^plan-.*\.js$/.test(n)).map((n) => join(APP, 'js/views', n)),
];
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
const RULES = [
  [/\binnerHTML\b/, 'innerHTML'], [/\bouterHTML\b/, 'outerHTML'], [/\binsertAdjacentHTML\b/, 'insertAdjacentHTML'],
  [/\beval\s*\(/, 'eval('], [/\bnew Function\s*\(/, 'new Function('], [/document\.write\s*\(/, 'document.write'],
  [/\bstyle\s*=\s*["']/, 'style inline'], [/\bon[a-z]+\s*=\s*["']/i, 'handler inline'],
  [/https?:\/\//, 'http(s)://'], [/setAttribute\(\s*['"]style['"]/, "setAttribute('style')"], [/\.style\b/, '.style'],
];
function segment(src, start) {
  let depth = 0; let q = null;
  for (let i = src.indexOf('(', start); i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; continue; }
    if (c === '(') depth++;
    else if (c === ')') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  return src.slice(start);
}
export function deadButtons(src) {
  const bad = [];
  for (const m of src.matchAll(/h\(\s*'button'/g)) {
    const seg = segment(src, m.index);
    if (/\bonclick\s*:/.test(seg)) continue;
    const line = src.lastIndexOf('\n', m.index) + 1;
    const decl = /(?:const|let)\s+(\w+)\s*=\s*$/.exec(src.slice(line, m.index));
    if (decl && new RegExp(`guarded\\(\\s*${decl[1]}\\b|\\b${decl[1]}\\.addEventListener`).test(src)) continue;
    bad.push(seg.slice(0, 80));
  }
  return bad;
}

test('hay archivos de planeación que revisar', () => assert.ok(files.length >= 7));
for (const f of files) {
  test(`lint estático: ${f.replace(APP, '')}`, () => {
    const src = strip(readFileSync(f, 'utf8'));
    for (const [re, name] of RULES) assert.ok(!re.test(src), `${f}: contiene ${name}`);
    assert.deepEqual(deadButtons(src), [], `${f}: botones sin handler`);
  });
}
test('plan.css sin URLs ni colores literales', () => {
  const css = readFileSync(join(APP, 'css/plan.css'), 'utf8');
  assert.ok(!/https?:|url\(|#[0-9a-f]{3,6}\b/i.test(css));
});
test('la heurística detecta un botón muerto', () => {
  assert.equal(deadButtons("const x = h('button', { type: 'button' }, 'a');").length, 1);
  assert.equal(deadButtons("h('button', { onclick: f }, 'a')").length, 0);
});
test('planRoutes y planMoreEntries', async () => {
  const { planRoutes, planMoreEntries } = await import('../../app/js/views/plan-routes.js');
  const r = planRoutes({});
  assert.deepEqual(Object.keys(r), ['/presupuestos', '/suscripciones', '/calendario', '/tarjetas', '/tarjetas/:id']);
  for (const v of Object.values(r)) assert.equal(typeof v.render, 'function');
  for (const e of planMoreEntries) assert.ok(e.label && e.href.startsWith('#/') && e.icon);
});
