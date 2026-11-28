import { s } from './dom.js';

// Trazo 1.75px, rejilla 24. Datos estáticos del código (no vienen de la base de datos).
const PATHS = {
  home: ['M4 11l8-7 8 7', 'M6 10v9h12v-9', 'M10 19v-5h4v5'],
  list: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  plus: ['M12 5v14', 'M5 12h14'],
  target: ['M12 3a9 9 0 1 0 9 9', 'M12 7a5 5 0 1 0 5 5', 'M12 12l8-8'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  alert: ['M12 4l9 16H3z', 'M12 10v4', 'M12 17.5h.01'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  chevronRight: ['M9 6l6 6-6 6'],
  chevronLeft: ['M15 6l-6 6 6 6'],
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M20 20l-4-4'],
  tag: ['M3 12V4h8l10 10-8 8z', 'M7.5 8h.01'],
  copy: ['M9 9h11v11H9z', 'M5 15V4h11'],
  rule: ['M4 6h10', 'M4 12h6', 'M4 18h10', 'M17 9l3 3-3 3'],
  clock: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'M12 8v4l3 2'],
  edit: ['M4 20h4L19 9l-4-4L4 16z', 'M13 7l4 4'],
  spark: ['M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z'],
  settings: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M4 12h2', 'M18 12h2', 'M12 4v2', 'M12 18v2'],
  inbox: ['M4 13l2-8h12l2 8', 'M4 13v6h16v-6h-5l-1 2h-4l-1-2z'],
};

export const ICON_NAMES = Object.keys(PATHS);

/** icon('home', {size:'sm'|'lg'}) -> <svg aria-hidden> */
export function icon(name, { size } = {}) {
  const d = PATHS[name];
  if (!d) throw new RangeError(`icono desconocido: ${name}`);
  const cls = ['icon', size === 'sm' ? 'icon--sm' : size === 'lg' ? 'icon--lg' : ''].filter(Boolean).join(' ');
  return s('svg', { class: cls, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
    ...d.map((p) => s('path', { d: p })));
}
