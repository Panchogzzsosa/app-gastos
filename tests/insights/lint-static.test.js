// Mismas prohibiciones que tests/views/lint-static.test.js, aplicadas a los archivos de insights.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buttonsWithoutHandler } from '../views/lint-static.test.js';

const ROOT = new URL('../../app/', import.meta.url).pathname;
const files = [
  ...readdirSync(join(ROOT, 'js/views')).filter((n) => n.startsWith('insights-')).map((n) => join(ROOT, 'js/views', n)),
  join(ROOT, 'js/app/insights-service.js'),
];
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
const RULES = [
  [/\binnerHTML\b/, 'innerHTML'], [/\bouterHTML\b/, 'outerHTML'], [/\binsertAdjacentHTML\b/, 'insertAdjacentHTML'],
  [/\beval\s*\(/, 'eval('], [/\bnew Function\s*\(/, 'new Function('], [/document\.write\s*\(/, 'document.write'],
  [/\bstyle\s*=\s*["']/, 'style="" inline'], [/\bon[a-z]+\s*=\s*["']/i, 'handler inline'],
  [/https?:\/\//, 'http(s)://'], [/setAttribute\(\s*['"]style['"]/, "setAttribute('style')"],
];

test('hay archivos de insights que revisar', () => assert.ok(files.length >= 9));
for (const f of files) {
  test(`lint estático: ${f.replace(ROOT, '')}`, () => {
    const src = strip(readFileSync(f, 'utf8'));
    for (const [re, name] of RULES) assert.ok(!re.test(src), `${f}: contiene ${name}`);
    assert.deepEqual(buttonsWithoutHandler(src), [], `${f}: botones sin handler`);
  });
}
test('las rutas exportadas son las acordadas y las entradas de Más usan iconos existentes', async () => {
  const { insightsMoreEntries } = await import('../../app/js/views/insights-routes.js');
  const { ICON_NAMES } = await import('../../app/js/ui/icons.js');
  const routes = readFileSync(join(ROOT, 'js/views/insights-routes.js'), 'utf8');
  for (const p of ['/metas', '/metas/:id', '/deudas', '/patrimonio', '/reportes', '/proyeccion', '/asistente']) assert.ok(routes.includes(`'${p}'`), p);
  for (const e of insightsMoreEntries) { assert.ok(ICON_NAMES.includes(e.icon), e.icon); assert.match(e.href, /^#\//); assert.ok(e.label); }
});
