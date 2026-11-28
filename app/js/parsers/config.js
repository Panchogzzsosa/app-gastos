// Configuración única de los parsers. Para escuchar otro paquete, añádelo aquí (y solo aquí).
// Lista blanca explícita: todo paquete que no esté aquí se ignora sin leerse.
export const BBVA_PACKAGES = Object.freeze(['com.bancomer.mbanking']);
export const ALLOWED_PACKAGES = Object.freeze([...BBVA_PACKAGES]);
export const TIMEZONE = 'America/Mexico_City';

export function isAllowedPackage(pkg) {
  return typeof pkg === 'string' && ALLOWED_PACKAGES.includes(pkg);
}
