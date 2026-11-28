// Reglas de clasificación (docs/contracts/parser.md §Reglas). Puro: nada de DB.

const strip = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const PREFIX = /^(?:EBANX\s*\d*\s*\*|MP\s*\*|PAYPAL\s*\*|CLIP\s*MX\s*\*|STP\s*\*|STP\s+)\s*/;

/** `EBANX 1*SHEIN1` → `SHEIN`. Mayúsculas, sin acentos, sin prefijo de procesador ni sufijo numérico. */
export function normalizeMerchant(raw) {
  if (raw == null) return null;
  let s = strip(raw).replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) { const t = s.replace(PREFIX, ''); if (t === s) break; s = t; }
  s = s.replace(/([A-Z])\d+$/, '$1').replace(/\s+#?\d+$/, '').replace(/\s+/g, ' ').trim();
  return s || null;
}

const MATCH_KEYS = ['bank', 'accountLast4', 'kind', 'merchantEquals', 'merchantContains', 'merchantRegex', 'descriptionContains', 'amountMin', 'amountMax', 'amountEquals'];
export const specificity = (match) => MATCH_KEYS.filter((k) => match[k] !== undefined && match[k] !== null).length;
const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

/**
 * ctx: { bank, accountLast4, kind, noticeKind, merchantRaw, merchantNorm, description, amountCents }
 * Todas las claves presentes deben cumplirse. Un match vacío no coincide nunca.
 */
export function matchesRule(match, ctx) {
  if (!match || specificity(match) === 0) return false;
  const norm = ctx.merchantNorm ?? normalizeMerchant(ctx.merchantRaw) ?? '';
  const amt = ctx.amountCents;
  if (match.bank != null && (ctx.bank || '').toLowerCase() !== String(match.bank).toLowerCase()) return false;
  if (match.accountLast4 != null && String(ctx.accountLast4 ?? '') !== String(match.accountLast4)) return false;
  if (match.kind != null && match.kind !== ctx.kind && match.kind !== ctx.noticeKind) return false;
  if (match.merchantEquals != null && normalizeMerchant(match.merchantEquals) !== norm) return false;
  if (match.merchantContains != null && !norm.includes(strip(match.merchantContains))) return false;
  if (match.merchantRegex != null) {
    let re; try { re = new RegExp(match.merchantRegex, 'i'); } catch { return false; }
    if (!re.test(ctx.merchantRaw ?? '') && !re.test(norm)) return false;
  }
  if (match.descriptionContains != null && !strip(ctx.description ?? '').includes(strip(match.descriptionContains))) return false;
  if (match.amountMin != null && !(amt >= match.amountMin)) return false;
  if (match.amountMax != null && !(amt <= match.amountMax)) return false;
  if (match.amountEquals != null && amt !== match.amountEquals) return false;
  return true;
}

/** Gana mayor priority, luego más específica, luego id menor (determinista). */
export function selectRule(rules, ctx) {
  const hits = [];
  for (const r of rules) {
    if (r.enabled === 0 || r.enabled === false) continue;
    const match = parse(r.match_json ?? r.match);
    if (matchesRule(match, ctx)) hits.push({ rule: r, match, spec: specificity(match) });
  }
  hits.sort((a, b) => (b.rule.priority ?? 100) - (a.rule.priority ?? 100) || b.spec - a.spec || (a.rule.id ?? 0) - (b.rule.id ?? 0));
  return hits.length ? { rule: hits[0].rule, matched: hits.length } : null;
}

const ACTION_FIELDS = [['setCategoryId', 'category_id'], ['setMerchantNorm', 'merchant_norm'], ['setKind', 'kind'], ['setIncomeType', 'income_type'], ['setIsSaving', 'is_saving'], ['setAccountId', 'account_id']];

/**
 * Aplica una regla sobre el estado actual del movimiento (`current`, columnas snake_case).
 * Devuelve el parche, el historial (actor 'rule') y la explicación. Solo registra cambios reales.
 */
export function applyRule(rule, current) {
  const action = parse(rule.action_json ?? rule.action);
  const patch = {}, history = [];
  for (const [key, field] of ACTION_FIELDS) {
    if (action[key] === undefined) continue;
    const next = field === 'is_saving' ? (action[key] ? 1 : 0) : action[key];
    if ((current[field] ?? null) === next) continue;
    patch[field] = next;
    history.push({ field, old_value: current[field] == null ? null : String(current[field]), new_value: next == null ? null : String(next), actor: 'rule' });
  }
  return { patch, history, ignore: !!action.ignore, addTags: action.addTags || [], ruleId: rule.id ?? null, explanation: `clasificado por regla #${rule.id ?? '?'}` };
}
/** Reversible: parche que restaura los valores anteriores a partir del historial de la regla. */
export function revertPatch(history) {
  const patch = {};
  for (const h of history) patch[h.field] = h.old_value === null ? null : /^-?\d+$/.test(h.old_value) && h.field !== 'merchant_norm' ? Number(h.old_value) : h.old_value;
  return patch;
}

/**
 * Sugiere reglas tras `threshold` (2) correcciones iguales de categoría para el mismo comercio.
 * @param {{corrections:Array<{merchant_norm:string, category_id:number, ts:number}>, rules?:Array, threshold?:number}} p
 */
export function suggestRules({ corrections, rules = [], threshold = 2 }) {
  const by = new Map();
  for (const c of [...corrections].sort((a, b) => a.ts - b.ts)) {
    if (!c.merchant_norm || c.category_id == null) continue;
    const key = c.merchant_norm;
    const g = by.get(key) || { last: null, counts: new Map() };
    g.counts.set(c.category_id, (g.counts.get(c.category_id) || 0) + 1);
    g.last = c.category_id;
    by.set(key, g);
  }
  const out = [];
  for (const [merchant, g] of by) {
    const n = g.counts.get(g.last);
    if (n < threshold) continue; // la corrección más reciente debe haberse repetido
    const covered = rules.some((r) => {
      const m = parse(r.match_json ?? r.match), a = parse(r.action_json ?? r.action);
      return m.merchantEquals && normalizeMerchant(m.merchantEquals) === merchant && a.setCategoryId === g.last;
    });
    if (covered) continue;
    out.push({ match: { merchantEquals: merchant }, action: { setCategoryId: g.last }, source: 'learned', corrections: n,
      reason: `Corregiste ${merchant} ${n} veces a la misma categoría` });
  }
  return out;
}
