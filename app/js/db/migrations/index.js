// Lista ordenada: el WebView no puede listar directorios. Añadir cada migración nueva al final.
import * as m0001 from './0001_core.js';
import * as m0002 from './0002_planning.js';

export const migrations = [
  { version: 1, name: m0001.name, up: m0001.up },
  { version: 2, name: m0002.name, up: m0002.up },
];
