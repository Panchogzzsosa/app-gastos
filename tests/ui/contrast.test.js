import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../app/css/tokens.css', import.meta.url), 'utf8');
function block(selector) {
  const i = css.indexOf(selector + '{');
  assert.ok(i >= 0, selector);
  return css.slice(i + selector.length + 1, css.indexOf('\n}', i));
}
function vars(text) { const o = {}; for (const m of text.matchAll(/--([\w-]+):\s*([^;]+);/g)) o[m[1]] = m[2].trim(); return o; }
const dark = vars(block(':root'));
const light = { ...dark, ...vars(block(':root[data-theme="light"]')) };

function rgba(v) {
  let m = /^#([0-9a-f]{6})$/i.exec(v);
  if (m) { const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255, 1]; }
  m = /^rgba?\(([^)]+)\)$/.exec(v);
  if (m) { const p = m[1].split(',').map((x) => parseFloat(x)); return [p[0], p[1], p[2], p[3] ?? 1]; }
  throw new Error('color no soportado: ' + v);
}
function over(fg, bg) { const a = fg[3]; return [0, 1, 2].map((i) => Math.round(fg[i] * a + bg[i] * (1 - a))).concat(1); }
function lum([r, g, b]) { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); }
function ratioOf(a, b) { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }

for (const [name, t] of [['oscuro', dark], ['claro', light]]) {
  const bg = rgba(t.bg), surface = rgba(t.surface), raised = rgba(t['bg-raised']);
  const pairs = [];
  for (const base of [['bg', bg], ['surface', surface], ['bg-raised', raised]]) {
    for (const k of ['text', 'text-2', 'text-3', 'marca', 'ingreso', 'ahorro', 'atencion', 'alerta']) pairs.push([k, rgba(t[k]), base[0], base[1], 4.5]);
  }
  for (let i = 1; i <= 8; i++) pairs.push([`cat-${i}`, rgba(t[`cat-${i}`]), 'bg', bg, 3]);   // puntos/segmentos: 3:1 para gráficos
  for (const tone of ['ingreso', 'ahorro', 'atencion', 'alerta']) pairs.push([`${tone} sobre ${tone}-bg`, rgba(t[tone]), 'bg+tinte', over(rgba(t[`${tone}-bg`]), bg), 4.5]);
  pairs.push(['on-color sobre marca', rgba(t['on-color']), 'marca', rgba(t.marca), 4.5]);
  pairs.push(['on-color sobre alerta', rgba(t['on-color']), 'alerta', rgba(t.alerta), 4.5]);
  pairs.push(['text sobre vidrio', rgba(t.text), 'glass sobre bg', over(rgba(t.glass), bg), 4.5]);
  for (const [k, fg, bname, b, min] of pairs) {
    test(`contraste AA (${name}): ${k} sobre ${bname} >= ${min}`, () => {
      const r = ratioOf(fg, b);
      assert.ok(r >= min, `${k} sobre ${bname}: ${r.toFixed(2)} < ${min}`);
    });
  }
}
test('radios <= 20px', () => {
  for (const m of css.matchAll(/--r-(?!pill)\w+:\s*(\d+)px/g)) assert.ok(Number(m[1]) <= 20);
});
test('blur <= 20px', () => {
  assert.ok(Number.parseInt(dark.blur) <= 20 && Number.parseInt(dark['blur-sheet']) <= 20);
});
