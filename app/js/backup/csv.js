// CSV para Excel/Sheets: UTF-8 con BOM, separador coma, saltos CRLF, comillas escapadas y
// protección contra inyección de fórmulas (celdas de texto que empiezan con = + - @ TAB CR llevan prefijo ').
export const BOM = '﻿';
const FORMULA_START = /^[=+\-@\t\r]/;

/** Texto de usuario -> celda segura. */
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Celda numérica generada por la app (nunca texto de usuario): no se prefija. Solo acepta enteros/decimales simples. */
export function csvNumber(text) {
  if (!/^-?\d+(\.\d+)?$/.test(text)) throw new TypeError('celda numérica inválida');
  return text;
}

export const NUM = Symbol('num');
/** Marca una celda como numérica generada por la app. */
export const num = (text) => ({ [NUM]: csvNumber(text) });

export function csvRow(cells) {
  return cells.map((c) => (c && typeof c === 'object' && NUM in c ? c[NUM] : csvCell(c))).join(',');
}

/** rows: arreglos de celdas. -> texto CSV con BOM y CRLF. */
export function toCsv(header, rows) {
  return BOM + [header, ...rows].map(csvRow).join('\r\n') + '\r\n';
}

/** Centavos enteros -> "123.45" sin pasar por float. */
export function centsToDecimal(cents) {
  if (!Number.isSafeInteger(cents)) throw new TypeError('centavos deben ser enteros');
  const sign = cents < 0 ? '-' : '';
  const a = Math.abs(cents);
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}
