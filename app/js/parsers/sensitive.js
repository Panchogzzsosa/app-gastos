// Filtro de seguridad: notificaciones con OTP/claves/códigos NO se parsean ni se guardan.
// Acepta una RawNotification o un string. Texto comparado en minúsculas y sin acentos.
import { normalizeText, stripAccents, stripTrailer } from './normalizer.js';

const PATTERNS = [
  /\botp\b/,
  /\bnip\b/,
  /\bpin\b/,
  /\btoken\b/,
  /\bcvv2?\b/,
  /\bcvc\b/,
  /\bclave\b(?!\s{1,3}de\s{1,3}rastreo)/, // "clave de rastreo" (SPEI) no es secreta
  /\bcontrasena\b/,
  /\bcodigo\s{1,3}(?:de\s{1,3})?(?:verificacion|seguridad|confirmacion|acceso|autorizacion|activacion|unico)\b/,
  /\bcodigo\b[^.\d]{0,40}\d{4,8}\b/,
  /\bverificacion\b/,
  /\bno\s{1,3}(?:lo\s{1,3}|la\s{1,3}|los\s{1,3}|las\s{1,3}|se\s{1,3}lo\s{1,3})?(?:compartas|compartir|reveles|digas|des)\b/,
];

export function isSensitive(raw) {
  let parts;
  if (typeof raw === 'string') parts = [raw];
  else if (raw && typeof raw === 'object') parts = [raw.title, raw.text, raw.big_text, raw.sub_text];
  else return false;
  const text = stripAccents(parts.map((p) => stripTrailer(normalizeText(p))).join(' ')).toLowerCase();
  return PATTERNS.some((re) => re.test(text));
}
