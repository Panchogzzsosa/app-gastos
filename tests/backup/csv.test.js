import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, centsToDecimal, toCsv, BOM, num } from '../../app/js/backup/csv.js';
import { exportMovementsCsv } from '../../app/js/backup/export.js';
import { seededDb } from './helpers.js';

test('inyección de fórmulas: se prefija con apóstrofo', () => {
  for (const evil of ['=1+1', '+cmd|calc', '-2+3', '@SUM(A1)', '\t=x', '\r=x', '=HYPERLINK("http://x","clic")']) {
    assert.ok(csvCell(evil).replace(/^"/, '').startsWith("'"), evil);
  }
  assert.equal(csvCell('Café'), 'Café');
  assert.equal(csvCell('a=b'), 'a=b');
  assert.equal(csvCell(null), '');
});
test('escape de comas, comillas y saltos de línea', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('di "hola"'), '"di ""hola"""');
  assert.equal(csvCell('l1\nl2'), '"l1\nl2"');
  assert.equal(csvCell('l1\r\nl2'), '"l1\r\nl2"');
  assert.equal(csvCell('=a,b'), `"'=a,b"`);
});
test('centavos a decimal sin float', () => {
  assert.equal(centsToDecimal(0), '0.00');
  assert.equal(centsToDecimal(5), '0.05');
  assert.equal(centsToDecimal(12345), '123.45');
  assert.equal(centsToDecimal(-100), '-1.00');
  assert.equal(centsToDecimal(Number.MAX_SAFE_INTEGER), '90071992547409.91');
  assert.throws(() => centsToDecimal(1.5));
});
test('toCsv: BOM, CRLF y celdas numéricas internas sin prefijo', () => {
  const out = toCsv(['a', 'b'], [[num('-1.50'), 'x']]);
  assert.ok(out.startsWith(BOM));
  assert.equal(out, `${BOM}a,b\r\n-1.50,x\r\n`);
  assert.throws(() => num('=1+1'));
});

test('exportMovementsCsv sobre la base de prueba: contenido, BOM y neutralización', async () => {
  const { db } = await seededDb();
  const csv = await exportMovementsCsv(db);
  const bytes = new TextEncoder().encode(csv);
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 con BOM');
  const lines = csv.slice(1).split('\r\n');
  assert.match(lines[0], /^ID,Fecha,Hora,Tipo,Estado,Cuenta/);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"")"`), 'comercio con fórmula neutralizado y escapado');
  assert.ok(csv.includes("'+cmd|calc"));
  assert.ok(csv.includes("'@suma"));
  assert.ok(csv.includes('"a, ""b""\nc"'), 'notas con coma, comillas y salto');
  assert.ok(csv.includes('123.45,-123.45'), 'monto y monto con signo sin prefijo');
  assert.ok(csv.includes('Súper 60.00 | Restaurantes 39.99'), 'partes del reparto');
  assert.ok(csv.includes("'-neg; viaje"), 'etiquetas (orden alfabético; la que empieza con - se neutraliza)');
  // Ninguna celda de texto empieza con un disparador de fórmula.
  for (const line of lines.slice(1).filter(Boolean)) {
    for (const cell of line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []) {
      const c = cell.replace(/,$/, '').replace(/^"/, '');
      if (/^[=+@]/.test(c)) assert.fail(`celda peligrosa: ${cell}`);
      if (/^-/.test(c)) assert.match(c, /^-\d+\.\d{2}$/, `celda con signo no numérica: ${cell}`);
    }
  }
});
