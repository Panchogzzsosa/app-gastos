// Ajustes tipados. El valor se guarda como JSON (número, booleano o texto) en settings.value.
const DEFAULTS = {
  monthly_cap_cents: 2000000,
  savings_goal_cents: 1000000,
  expected_income_cents: 3000000,
  lock_enabled: false,
  reduce_motion: false,
};
const INT_KEYS = new Set(['monthly_cap_cents', 'savings_goal_cents', 'expected_income_cents']);
const BOOL_KEYS = new Set(['lock_enabled', 'reduce_motion']);

function decode(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function getSetting(db, key, fallback = DEFAULTS[key] ?? null) {
  const rows = await db.query('SELECT value FROM settings WHERE key = ?', [key]);
  return rows.length ? decode(rows[0].value) : fallback;
}

export async function setSetting(db, key, value) {
  if (INT_KEYS.has(key) && !Number.isSafeInteger(value)) throw new RangeError(`${key} debe ser entero (centavos)`);
  if (BOOL_KEYS.has(key) && typeof value !== 'boolean') throw new TypeError(`${key} debe ser booleano`);
  if (value === undefined || value === null) throw new TypeError('valor requerido');
  await db.exec('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]);
  return value;
}

export async function getAllSettings(db) {
  const out = { ...DEFAULTS };
  for (const r of await db.query('SELECT key, value FROM settings ORDER BY key')) out[r.key] = decode(r.value);
  return out;
}
