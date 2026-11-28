// Presupuestos por categoría y alertas (≥80 % aviso, ≥100 % excedido). Puro.
import { spendByCategory } from './semantics.js';

export const WARN_AT = 0.8;
/** ids de la categoría y de todas sus subcategorías. */
export function categoryFamily(categoryId, categories = []) {
  const ids = new Set([categoryId]);
  let grew = true;
  while (grew) { grew = false; for (const c of categories) if (c.parent_id != null && ids.has(c.parent_id) && !ids.has(c.id)) { ids.add(c.id); grew = true; } }
  return ids;
}
/**
 * @param {{budgets:Array<{category_id:number,cap_cents:number}>, movements:Array, range:{start:number,end:number}, categories?:Array}} p
 */
export function budgetProgress({ budgets, movements, range, categories = [] }) {
  const byCat = spendByCategory(movements, range);
  return budgets.map((b) => {
    let spent = 0;
    for (const id of categoryFamily(b.category_id, categories)) spent += byCat.get(id) || 0;
    spent = Math.max(0, spent);
    const ratio = b.cap_cents > 0 ? spent / b.cap_cents : (spent > 0 ? Infinity : 0);
    const level = ratio >= 1 ? 'over' : ratio >= WARN_AT ? 'warn' : 'ok';
    return { categoryId: b.category_id, capCents: b.cap_cents, spentCents: spent, remainingCents: b.cap_cents - spent,
      percent: Number.isFinite(ratio) ? Math.round(ratio * 1000) / 10 : null, level };
  });
}
export function budgetAlerts(progress) {
  return progress.filter((p) => p.level !== 'ok').map((p) => ({ categoryId: p.categoryId, level: p.level, percent: p.percent,
    message: p.level === 'over' ? 'Presupuesto excedido' : 'Vas en 80 % o más del presupuesto' }))
    .sort((a, b) => (a.level === 'over' ? 0 : 1) - (b.level === 'over' ? 0 : 1));
}
