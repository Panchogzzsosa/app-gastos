import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const ROOT = new URL('../../app/', import.meta.url).pathname;
function walk(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (['.js', '.css'].includes(extname(p))) out.push(p);
  }
  return out;
}
const files = [...walk(join(ROOT, 'js/ui')), ...walk(join(ROOT, 'css'))];
// Quita comentarios (las URLs de licencia solo pueden vivir en comentarios).
function stripComments(src, ext) {
  let s = src.replace(/\/\*[\s\S]*?\*\//g, '');
  if (ext === '.js') s = s.replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
  return s;
}
const RULES = [
  [/\binnerHTML\b/, 'innerHTML'], [/\bouterHTML\b/, 'outerHTML'], [/\binsertAdjacentHTML\b/, 'insertAdjacentHTML'],
  [/\beval\s*\(/, 'eval('], [/\bnew Function\s*\(/, 'new Function('], [/https?:\/\//, 'http(s)://'], [/@import\s+url\(/, '@import url('],
  [/document\.write\s*\(/, 'document.write'],
  [/setAttribute\(\s*['"]style['"]/, "setAttribute('style') (CSP style-src 'self')"],
];
test('hay archivos que revisar', () => assert.ok(files.length > 10));
for (const f of files) {
  test(`lint estático: ${f.replace(ROOT, '')}`, () => {
    const src = stripComments(readFileSync(f, 'utf8'), extname(f));
    for (const [re, name] of RULES) assert.ok(!re.test(src), `${f}: contiene ${name}`);
  });
}
test('CSS: sin gradientes multicolor ni radios > 20px literales', () => {
  for (const f of files.filter((x) => x.endsWith('.css'))) {
    const src = stripComments(readFileSync(f, 'utf8'), '.css');
    for (const m of src.matchAll(/border-radius:\s*(\d+)px/g)) assert.ok(Number(m[1]) <= 20, `${f}: radio ${m[1]}px`);
    for (const m of src.matchAll(/(?:linear|conic)-gradient\(/g)) assert.fail(`${f}: gradiente no permitido`);
    for (const m of src.matchAll(/blur\((\d+)px\)/g)) assert.ok(Number(m[1]) <= 20, `${f}: blur ${m[1]}px`);
  }
});
test('CSS: solo transform/opacity en transiciones (excepto color/fondo de estados)', () => {
  for (const f of files.filter((x) => x.endsWith('.css'))) {
    const src = stripComments(readFileSync(f, 'utf8'), '.css');
    for (const m of src.matchAll(/transition:\s*([^;}]+)/g)) {
      for (const part of m[1].replace(/var\([^)]*\)/g, "v").split(",")) {
        const prop = part.trim().split(/\s+/)[0];
        assert.ok(['none', 'transform', 'opacity', 'background-color', 'border-color', 'stroke-dashoffset', 'color'].includes(prop), `${f}: transition de ${prop}`);
      }
    }
    assert.ok(!/transition(?:-property)?:[^;}]*\b(width|height|top|left|box-shadow|backdrop-filter)\b/.test(src), `${f}: transición de propiedad de layout`);
  }
});
