import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';

const ROOT = new URL('../../app/', import.meta.url).pathname;
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const files = [...walk(join(ROOT, 'js/views')), ...walk(join(ROOT, 'js/app')), join(ROOT, 'index.html'), join(ROOT, 'main.js')]
  .filter((f) => ['.js', '.html'].includes(extname(f)));

function stripComments(src, ext) {
  let s = src;
  if (ext === '.html') return s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/\/\*[\s\S]*?\*\//g, '');
  return s.replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
}
const RULES = [
  [/\binnerHTML\b/, 'innerHTML'], [/\bouterHTML\b/, 'outerHTML'], [/\binsertAdjacentHTML\b/, 'insertAdjacentHTML'],
  [/\beval\s*\(/, 'eval('], [/\bnew Function\s*\(/, 'new Function('], [/document\.write\s*\(/, 'document.write'],
  [/\bstyle\s*=\s*["']/, 'style="" inline'], [/\bon[a-z]+\s*=\s*["']/i, 'handler inline (onclick="...")'],
  [/https?:\/\//, 'http(s)://'], [/setAttribute\(\s*['"]style['"]/, "setAttribute('style')"],
];

/** Segmento completo de la llamada que empieza en `start` (parentiza respetando cadenas). */
export function callSegment(src, start) {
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
/** Botones h('button', …) sin handler: ni onclick en la llamada ni addEventListener/guarded sobre su variable. */
export function buttonsWithoutHandler(src) {
  const bad = [];
  for (const m of src.matchAll(/h\(\s*'button'/g)) {
    const seg = callSegment(src, m.index);
    if (/\bonclick\s*:/.test(seg)) continue;
    const lineStart = src.lastIndexOf('\n', m.index) + 1;
    const decl = /(?:const|let)\s+(\w+)\s*=\s*$/.exec(src.slice(lineStart, m.index));
    if (decl) {
      const name = decl[1];
      if (new RegExp(`guarded\\(\\s*${name}\\b|\\b${name}\\.(addEventListener|onclick)|\\b${name}\\.click`).test(src)) continue;
      if (new RegExp(`\\b${name}\\b[^;]*\\bonclick\\b`).test(src)) continue;
    }
    // Botones que reciben su handler al devolverse en una función constructora (p. ej. btn(...)): se detectan arriba.
    bad.push(seg.slice(0, 80).replace(/\s+/g, ' '));
  }
  return bad;
}

test('hay archivos que revisar', () => assert.ok(files.length > 15));
for (const f of files) {
  test(`lint estático: ${f.replace(ROOT, '')}`, () => {
    const src = stripComments(readFileSync(f, 'utf8'), extname(f));
    for (const [re, name] of RULES) assert.ok(!re.test(src), `${f}: contiene ${name}`);
    if (extname(f) === '.js') assert.deepEqual(buttonsWithoutHandler(src), [], `${f}: botones sin handler`);
    if (extname(f) === '.html') assert.ok(!/<button\b/i.test(src), 'index.html no debe tener botones sin handler');
  });
}
test('la heurística detecta un botón muerto', () => {
  assert.equal(buttonsWithoutHandler("const x = h('button', { type: 'button' }, 'Hola');").length, 1);
  assert.equal(buttonsWithoutHandler("const x = h('button', { onclick: () => 1 }, 'Hola');").length, 0);
  assert.equal(buttonsWithoutHandler("const b = h('button', null, 'Hola'); guarded(b, f);").length, 0);
});
test('index.html: CSP exacta, idioma, viewport y un solo script de módulo', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /<html lang="es-MX">/);
  assert.match(html, /viewport-fit=cover/);
  assert.ok(html.includes("content=\"default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; frame-src 'none'; object-src 'none'; connect-src 'none'\""));
  assert.deepEqual([...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]), ['<script type="module" src="main.js">']);
  assert.ok(html.indexOf('tokens.css') < html.indexOf('base.css') && html.indexOf('base.css') < html.indexOf('components.css'));
  assert.ok(html.includes('<main class="app-shell"><div id="app" class="view-host"></div></main>'));
});
