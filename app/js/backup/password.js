// Medidor simple de fortaleza de contraseña (estimación de entropía, sin dependencias). Orientativo, no una garantía.
const COMMON = new Set([
  'password', 'contrasena', 'contraseña', '12345678', '123456789', '1234567890', 'qwertyuiop', 'qwerty123', 'abc12345',
  'iloveyou', 'admin123', 'mexico123', 'password1', 'contrasena1', '11111111', '00000000', 'gastos123', 'respaldo123',
]);
export const STRENGTH_LABELS = ['Muy débil', 'Débil', 'Aceptable', 'Buena', 'Excelente'];

/** -> { score: 0..4, label, bits, ok, tips[] }.  ok = largo >= 8 y score >= 2. */
export function passwordStrength(pw) {
  const s = typeof pw === 'string' ? pw : '';
  const chars = [...s];
  const tips = [];
  if (!chars.length) return { score: 0, label: STRENGTH_LABELS[0], bits: 0, ok: false, tips: ['Escribe una contraseña.'] };
  let pool = 0;
  if (/[a-záéíóúñü]/.test(s)) pool += 26;
  if (/[A-ZÁÉÍÓÚÑÜ]/.test(s)) pool += 26;
  if (/\d/.test(s)) pool += 10;
  if (/[^a-zA-Z0-9áéíóúñüÁÉÍÓÚÑÜ]/.test(s)) pool += 33;
  const unique = new Set(chars).size;
  const effective = Math.min(chars.length, unique * 2); // repetir caracteres no suma
  let bits = effective * Math.log2(Math.max(pool, 2));
  if (COMMON.has(s.toLowerCase()) || /^(.)\1+$/.test(s) || /^(?:0123|1234|2345|abcd|qwer)/i.test(s)) bits = Math.min(bits, 10);
  const score = bits < 28 ? 0 : bits < 36 ? 1 : bits < 50 ? 2 : bits < 64 ? 3 : 4;
  if (chars.length < 8) tips.push('Usa al menos 8 caracteres.');
  else if (score < 3) tips.push('Mejor una frase larga de varias palabras, o mezcla mayúsculas, números y símbolos.');
  return { score, label: STRENGTH_LABELS[score], bits: Math.round(bits), ok: chars.length >= 8 && score >= 2, tips };
}
