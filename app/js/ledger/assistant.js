// Asistente LOCAL: lista CERRADA de intenciones, cifras siempre calculadas por funciones del ledger.
// Datos por inyección (proveedores); sin DB, sin red, sin inventar.
import { formatMXN, parseAmountToCents } from '../core/money.js';
import { estimateCompletion } from './goals.js';
import { addLocalDays, dayRange, localParts, monthRange, monthRangeOf, weekRange, DAY_MS, startOfLocalDay } from './time.js';
import { spendByCategory, sumSpend, inPeriod, spendSigned } from './semantics.js';
import { categoryFamily } from './budgets.js';
import { computeHomeSummary, daysRemaining } from './summary.js';

export const SUGGESTIONS = [
  '¿Cuánto gasté en comida este mes?',
  '¿Cuánto gasté el mes pasado?',
  '¿Cuánto puedo gastar esta semana?',
  '¿Qué categoría subió más contra el mes anterior?',
  '¿En cuánto tiempo alcanzo $50,000 ahorrando $2,000 al mes?',
  '¿Cuáles son mis comercios principales del mes?',
];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ').trim();
const money = (c) => formatMXN(c);

/** Interpreta el rango temporal del texto (ya normalizado). Por omisión, el mes actual. */
export function parseRange(t, now) {
  const p = localParts(now);
  if (/\bhoy\b/.test(t)) return { ...dayRange(now), label: 'hoy' };
  if (/\bayer\b/.test(t)) { const d = dayRange(addLocalDays(now, -1)); return { ...d, label: 'ayer' }; }
  if (/semana pasada/.test(t)) return { ...weekRange(addLocalDays(now, -7)), label: 'la semana pasada' };
  if (/(esta|la) semana/.test(t)) return { ...weekRange(now), label: 'esta semana' };
  if (/(mes pasado|mes anterior)/.test(t)) { const r = monthRange(p.y, p.m - 1); return { ...r, label: 'el mes pasado' }; }
  const last = /ultimos? (\d{1,3}) dias/.exec(t);
  if (last) { const n = Number(last[1]); return { start: addLocalDays(now, -(n - 1)), end: addLocalDays(startOfLocalDay(now), 1), label: `los últimos ${n} días` }; }
  for (let i = 0; i < 12; i++) if (new RegExp(`\\ben ${MONTHS[i]}\\b`).test(t)) {
    const y = i + 1 > p.m ? p.y - 1 : p.y; // un mes futuro se entiende del año pasado
    return { ...monthRange(y, i + 1), label: `en ${MONTHS[i]}` };
  }
  return { ...monthRangeOf(now), label: 'este mes' };
}
function findCategory(t, categories) {
  let best = null;
  for (const c of categories.filter((x) => x.kind === 'expense' || !x.kind)) {
    const name = norm(c.name), stem = name.replace(/s$/, '');
    const hit = t.includes(name) || (stem.length >= 4 && t.includes(stem));
    if (hit && (!best || name.length > best.len)) best = { c, len: name.length };
  }
  return best?.c ?? null;
}
function amounts(text) {
  const out = [];
  for (const m of text.matchAll(/\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/g)) {
    try { out.push(parseAmountToCents(`${m[1]}${m[2] ? '.' + m[2] : ''}`)); } catch { /* ignora */ }
  }
  return out;
}
const result = (answer, figures, queryUsed) => ({ answer, figures, queryUsed });

/**
 * @param {string} question
 * @param {{now:number, providers:{movements:(range)=>Promise<Array>|Array, categories:()=>Promise<Array>|Array, settings?:()=>object, accounts?:()=>Array, commitments?:(range)=>Array}}} env
 */
export async function answerQuestion(question, { now, providers }) {
  const t = norm(question || '');
  const unknown = () => ({ answer: 'No entendí la pregunta. Puedo responder cosas como:', figures: {}, queryUsed: null, suggestions: SUGGESTIONS });
  if (!t) return unknown();
  const categories = (await providers.categories?.()) ?? [];
  const catOf = (id) => categories.find((c) => c.id === id)?.name ?? 'Sin categoría';

  // 1. ¿Cuánto puedo gastar esta semana?
  if (/(cuanto )?(puedo|me queda|tengo para) gastar/.test(t) || /cuanto me queda/.test(t)) {
    const range = monthRangeOf(now), week = weekRange(now);
    const settings = (await providers.settings?.()) ?? {};
    const movements = await providers.movements(range);
    const commitments = (await providers.commitments?.(range)) ?? [];
    const s = computeHomeSummary({ range, now, movements, commitments, capCents: settings.capCents, expectedIncomeCents: settings.expectedIncomeCents, savingsGoalCents: settings.savingsGoalCents });
    if (s.quedaCents == null) return result('Aún no tienes un tope mensual definido; configúralo para calcular cuánto puedes gastar.', {}, { intent: 'can_spend_week', fn: 'computeHomeSummary', range });
    const diasSemana = Math.max(1, Math.min(daysRemaining({ start: range.start, end: week.end }, now), s.diasRestantes));
    const disponible = Math.min(Math.max(0, s.quedaCents), s.ritmoDiarioCents * diasSemana);
    return result(`Esta semana puedes gastar unos ${money(disponible)} (${money(s.ritmoDiarioCents)} al día por ${diasSemana} día${diasSemana === 1 ? '' : 's'}). Te quedan ${money(s.quedaCents)} del mes.`,
      { quedaCents: s.quedaCents, ritmoDiarioCents: s.ritmoDiarioCents, diasSemana, disponibleSemanaCents: disponible, topeCents: s.tope, gastadoCents: s.gastadoCents },
      { intent: 'can_spend_week', fn: 'computeHomeSummary', range });
  }
  // 2. Categoría que más subió.
  if (/(categoria|rubro).*(subio|aumento|crecio|mas)/.test(t) || /que (subio|aumento) mas/.test(t)) {
    const cur = monthRangeOf(now), p = localParts(now), prev = monthRange(p.y, p.m - 1);
    const elapsed = Math.round((startOfLocalDay(now) - cur.start) / DAY_MS) + 1;
    const prevCut = { start: prev.start, end: Math.min(prev.end, addLocalDays(prev.start, elapsed)) };
    const curNow = { start: cur.start, end: addLocalDays(startOfLocalDay(now), 1) };
    const movs = await providers.movements({ start: prev.start, end: curNow.end });
    const a = spendByCategory(movs, curNow), b = spendByCategory(movs, prevCut);
    const rows = [...new Set([...a.keys(), ...b.keys()])].map((id) => ({ id, nowCents: a.get(id) || 0, prevCents: b.get(id) || 0 }))
      .map((r) => ({ ...r, deltaCents: r.nowCents - r.prevCents })).sort((x, y) => y.deltaCents - x.deltaCents);
    const top = rows[0];
    if (!top || top.deltaCents <= 0) return result(`Ninguna categoría ha subido contra los primeros ${elapsed} días del mes anterior.`, { elapsedDays: elapsed }, { intent: 'category_increase', fn: 'spendByCategory', range: curNow });
    return result(`${catOf(top.id)} subió más: ${money(top.nowCents)} contra ${money(top.prevCents)} en los mismos ${elapsed} días del mes pasado (+${money(top.deltaCents)}).`,
      { categoryId: top.id, nowCents: top.nowCents, prevCents: top.prevCents, deltaCents: top.deltaCents, elapsedDays: elapsed }, { intent: 'category_increase', fn: 'spendByCategory', range: curNow, compared: prevCut });
  }
  // 3. Meta: en cuánto tiempo alcanzo $X ahorrando $Y al mes.
  if (/(alcanzo|llego|juntar|completo|ahorrando)/.test(t) && /(ahorr|al mes|mensual)/.test(t)) {
    const nums = amounts(question);
    if (nums.length < 2) return result('Dime la meta y cuánto ahorrarás, por ejemplo: "¿En cuánto tiempo alcanzo $50,000 ahorrando $2,000 al mes?".', {}, { intent: 'goal_time', fn: null });
    const [target, monthly] = nums;
    const est = estimateCompletion({ targetCents: target, currentCents: 0, monthlyCents: monthly, now });
    if (!est) return result('Con ese aporte no se alcanza la meta.', { targetCents: target, monthlyCents: monthly }, { intent: 'goal_time', fn: 'estimateCompletion' });
    const years = Math.floor(est.months / 12), rest = est.months % 12;
    const span = [years ? `${years} año${years === 1 ? '' : 's'}` : '', rest ? `${rest} mes${rest === 1 ? '' : 'es'}` : ''].filter(Boolean).join(' y ');
    return result(`Ahorrando ${money(monthly)} al mes alcanzas ${money(target)} en ${span} (${est.months} meses), sin contar intereses.`, { targetCents: target, monthlyCents: monthly, months: est.months, date: est.date }, { intent: 'goal_time', fn: 'estimateCompletion' });
  }
  // 4. Top comercios.
  if (/(comercios?|tiendas?|donde gaste|en que gaste)/.test(t) && /(top|mas|principal|mayor)|donde|en que/.test(t)) {
    const range = parseRange(t, now), movs = inPeriod(await providers.movements(range), range);
    const by = new Map();
    for (const m of movs) { const v = spendSigned(m); if (v > 0 && m.merchant_norm) by.set(m.merchant_norm, (by.get(m.merchant_norm) || 0) + v); }
    const top = [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 5).map(([merchant, cents]) => ({ merchant, cents }));
    if (!top.length) return result(`No hay gastos con comercio ${range.label}.`, { top: [] }, { intent: 'top_merchants', fn: 'spendSigned', range });
    return result(`Tus comercios con más gasto ${range.label}: ${top.map((x) => `${x.merchant} (${money(x.cents)})`).join(', ')}.`, { top }, { intent: 'top_merchants', fn: 'spendSigned', range });
  }
  // 5. Cuánto gasté (en <categoría>) (rango).
  if (/(cuanto|total).*(gaste|gasto|gastado|gastamos)|gaste/.test(t)) {
    const range = parseRange(t, now), movs = await providers.movements(range);
    const mentions = /\ben ([a-z ]+?)(?: (este|esta|el|la|en|del|de|hoy|ayer|los)\b|$)/.exec(t);
    const cat = findCategory(t, categories);
    if (!cat && mentions && !MONTHS.includes(mentions[1].trim()) && !/^(este|esta|total)/.test(mentions[1]) && !/semana|mes|dia/.test(mentions[1])) {
      return result(`No encontré la categoría "${mentions[1].trim()}". Categorías disponibles: ${categories.filter((c) => c.kind === 'expense').map((c) => c.name).join(', ') || 'ninguna'}.`, {}, { intent: 'spend_category', fn: null });
    }
    if (cat) {
      const ids = categoryFamily(cat.id, categories), by = spendByCategory(movs, range);
      const total = Math.max(0, [...ids].reduce((s, id) => s + (by.get(id) || 0), 0));
      return result(`Gastaste ${money(total)} en ${cat.name} ${range.label}.`, { totalCents: total, categoryId: cat.id }, { intent: 'spend_category', fn: 'spendByCategory', range, categoryId: cat.id });
    }
    const total = Math.max(0, sumSpend(inPeriod(movs, range)));
    return result(`Gastaste ${money(total)} ${range.label}.`, { totalCents: total }, { intent: 'spend_total', fn: 'sumSpend', range });
  }
  return unknown();
}
