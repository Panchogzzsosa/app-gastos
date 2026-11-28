// Servicios de la app: combinan repos + ledger y devuelven objetos planos listos para las vistas.
// Las vistas nunca tocan SQL; las pruebas ejercitan esta capa con la base de pruebas (tests/helpers/testdb.js).
import * as repo from '../db/repo/index.js';
import { computeHomeSummary } from '../ledger/summary.js';
import { processPending } from '../ledger/processor.js';
import { suggestRules, normalizeMerchant } from '../ledger/rules.js';
import { answerQuestion, SUGGESTIONS } from '../ledger/assistant.js';
import { dayRange, daysInMonth, localParts, monthRange, monthRangeOf } from '../ledger/time.js';
import { parseRaw } from '../parsers/registry.js';
import * as q from './queries.js';
import { captureState, colorIndexOf, dayLabel, describeHistory, groupByDay, reasonsSummary, ruleSentence, RULE_SOURCE_LABEL, timeLabel, toRow, ACCOUNT_KIND_LABEL } from './lib.js';

const LIQUID = new Set(['cash', 'debit', 'checking']);
export const INCOME_CHOICES = [
  { id: 'salary', label: 'Sueldo' },
  { id: 'refund', label: 'Reembolso' },
  { id: 'loan', label: 'Préstamo' },
  { id: 'other', label: 'Otro' },
];

/** Llama a un método del puente nativo (devuelve JSON) sin romper si no existe. */
export function callNative(native, name, ...args) {
  const fn = native && native[name];
  if (typeof fn !== 'function') return null;
  try {
    const r = fn.apply(native, args);
    return typeof r === 'string' ? JSON.parse(r) : r;
  } catch {
    return null;
  }
}

const requireCents = (v, what = 'El importe') => {
  if (!Number.isSafeInteger(v) || v <= 0) throw new RangeError(`${what} debe ser mayor a cero.`);
  return v;
};

export function createServices(db, { native = null, clock = () => Date.now() } = {}) {
  async function lookups() {
    const [catList, accList] = await Promise.all([
      repo.categories.listCategories(db, { includeArchived: true }),
      repo.accounts.listAccounts(db, { includeArchived: true }),
    ]);
    return { catList, accList, categories: new Map(catList.map((c) => [c.id, c])), accounts: new Map(accList.map((a) => [a.id, a])) };
  }
  async function categoryItems(kind = 'expense') {
    const [list, usage] = await Promise.all([repo.categories.listCategories(db, { kind }), q.categoryUsage(db)]);
    return list.map((c, i) => ({ c, i })).sort((a, b) => (usage.get(b.c.id) || 0) - (usage.get(a.c.id) || 0) || a.i - b.i)
      .map(({ c }) => ({ id: c.id, label: c.name, colorIndex: colorIndexOf(c) }));
  }
  const accountItems = (list) => list.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name, kind: a.kind, last4: a.last4, balanceCents: a.balance_cents }));

  // ---------- preferencias y arranque ----------
  async function getPrefs() {
    const s = await repo.settings.getAllSettings(db);
    return {
      reduceMotion: s.reduce_motion === true,
      noGlass: s.no_glass === true,
      theme: s.theme === 'light' ? 'light' : 'dark',
      fontScale: s.font_scale === 1.3 || s.font_scale === 2 ? s.font_scale : 1,
    };
  }
  const PREF_KEYS = { reduceMotion: 'reduce_motion', noGlass: 'no_glass', theme: 'theme', fontScale: 'font_scale' };
  async function setPref(key, value) {
    if (!PREF_KEYS[key]) throw new RangeError(`preferencia desconocida: ${key}`);
    await repo.settings.setSetting(db, PREF_KEYS[key], value);
    return getPrefs();
  }

  async function needsOnboarding() {
    if ((await repo.settings.getSetting(db, 'onboarding_done', false)) === true) return false;
    return !(await q.hasUserAccounts(db));
  }

  // ---------- reasignación de movimientos sin cuenta ----------
  /**
   * Movimientos automáticos sin cuenta: se resuelven por últimos 4 (cuenta o alias); un cargo "Compra con TDD"
   * sin dígitos va a la única cuenta de débito si solo hay una. Quita la razón `account_unmapped` de la revisión.
   */
  async function reassignUnmapped({ now = clock() } = {}) {
    const rows = await q.unmappedMovements(db);
    if (!rows.length) return { assigned: 0, checked: 0 };
    const accs = (await repo.accounts.listAccounts(db)).filter((a) => !a.archived);
    const debit = accs.filter((a) => a.kind === 'debit');
    let assigned = 0;
    for (const r of rows) {
      const cand = parseRaw(r).candidate;
      let acc = null;
      if (cand?.accountLast4) acc = await repo.accounts.resolveAccountByLast4(db, cand.accountLast4, { bank: cand.bank ?? null });
      else if (cand?.kind === 'CARGO_TARJETA' && debit.length === 1) acc = debit[0];
      if (!acc) continue;
      await repo.movements.updateMovement(db, r.id, { account_id: acc.id }, { actor: 'system', now });
      await q.removeUnmappedReason(db, r.id, now);
      assigned++;
    }
    return { assigned, checked: rows.length };
  }

  async function processNow({ now = clock(), limit = 200 } = {}) {
    try {
      const res = await processPending({ db, now, limit });
      if (res.parsed) res.reassigned = (await reassignUnmapped({ now })).assigned;
      return res;
    } catch (e) {
      return { error: true, message: 'No se pudieron procesar los avisos.', cause: e?.name };
    }
  }

  async function setupAccounts(list, { now = clock() } = {}) {
    const created = [];
    const fresh = [];
    for (const a of list) {
      const name = String(a.name || '').trim();
      if (!name) continue;
      const balance = Number.isSafeInteger(a.balanceCents) ? a.balanceCents : 0;
      if (a.kind === 'cash') {
        // La migración 0001 ya siembra "Efectivo": se reutiliza (solo se edita su saldo inicial).
        const existing = (await repo.accounts.listAccounts(db)).find((x) => x.kind === 'cash' && !x.archived);
        if (existing) {
          created.push(await repo.accounts.updateAccount(db, existing.id, { name, opening_balance_cents: balance, opening_date: now }));
          continue;
        }
      }
      const l4s = [a.last4, ...(a.extraLast4 || [])].map((x) => String(x ?? '').replace(/\D/g, '')).filter(Boolean);
      fresh.push({
        name, kind: a.kind, bank: a.bank || null, last4s: l4s, opening_balance_cents: a.kind === 'credit' ? -Math.abs(balance) : balance, opening_date: now,
        ...(a.kind === 'credit' ? { credit_limit_cents: a.creditLimitCents ?? null, statement_day: a.statementDay ?? null, payment_due_day: a.paymentDueDay ?? null } : {}),
      });
    }
    if (fresh.length) created.push(...(await repo.accounts.setupFromOnboarding(db, { accounts: fresh }, { now })).accounts);
    const reassigned = await reassignUnmapped({ now });
    return { accounts: created, reassigned };
  }

  async function finishOnboarding({ capCents, goalCents, incomeCents }) {
    if (Number.isSafeInteger(capCents)) await repo.settings.setSetting(db, 'monthly_cap_cents', capCents);
    if (Number.isSafeInteger(goalCents)) await repo.settings.setSetting(db, 'savings_goal_cents', goalCents);
    if (Number.isSafeInteger(incomeCents)) await repo.settings.setSetting(db, 'expected_income_cents', incomeCents);
    await repo.settings.setSetting(db, 'onboarding_done', true);
    return true;
  }

  // ---------- Inicio ----------
  async function loadHome({ now = clock() } = {}) {
    const range = monthRangeOf(now);
    const p = localParts(now);
    const [settings, lk, movs, toReview] = await Promise.all([
      repo.settings.getAllSettings(db), lookups(), q.monthMovements(db, range), repo.reviewItems.countOpenReviewItems(db),
    ]);
    const s = computeHomeSummary({
      range, now, capCents: settings.monthly_cap_cents, expectedIncomeCents: settings.expected_income_cents,
      savingsGoalCents: settings.savings_goal_cents, movements: movs, accounts: [], commitments: [], // F4: comprometido = 0
    });
    const today = dayRange(now);
    const reviewIds = await q.openReviewIds(db);
    const ctx = { categories: lk.categories, accounts: lk.accounts, reviewIds, now };
    const todayRows = movs.filter((m) => m.occurred_at >= today.start && m.occurred_at < today.end && m.status !== 'reversed').map((m) => toRow(m, ctx));
    const disponibleCents = lk.accList.filter((a) => !a.archived && LIQUID.has(a.kind)).reduce((t, a) => t + a.balance_cents, 0);
    return {
      year: p.y, month: p.m, budgetCents: s.tope ?? 0, spentCents: s.gastadoCents, daysTotal: daysInMonth(p.y, p.m), dayOfMonth: p.d,
      committedCents: s.comprometidoProximoCents, incomeInCents: s.ingresosDelMes, incomeExpectedCents: settings.expected_income_cents,
      todayRows, todaySubtotalCents: s.gastosDeHoy,
      uncategorized: { count: s.sinCategoria.count, cents: s.sinCategoria.totalCents },
      toReview, upcoming: [],
      extras: { disponibleCents, porClasificar: s.porClasificar, ahorradoCents: s.ahorradoCents, quedaCents: s.quedaCents, hasAccounts: lk.accList.some((a) => !a.archived) },
    };
  }

  async function loadBudgetView({ now = clock() } = {}) {
    const range = monthRangeOf(now);
    const [settings, lk, movs] = await Promise.all([repo.settings.getAllSettings(db), lookups(), q.monthMovements(db, range)]);
    const s = computeHomeSummary({ range, now, capCents: settings.monthly_cap_cents, expectedIncomeCents: settings.expected_income_cents, savingsGoalCents: settings.savings_goal_cents, movements: movs });
    const items = [];
    let uncategorizedCents = 0;
    for (const [k, v] of Object.entries(s.gastoPorCategoria)) {
      if (v <= 0) continue;
      if (k === 'none') { uncategorizedCents = v; continue; }
      const c = lk.categories.get(Number(k));
      items.push({ id: Number(k), label: c ? c.name : `Categoría ${k}`, valueCents: v, colorIndex: c ? colorIndexOf(c) : 8 });
    }
    return { year: localParts(now).y, month: localParts(now).m, capCents: s.tope ?? 0, spentCents: s.gastadoCents, quedaCents: s.quedaCents ?? 0, daysLeft: s.diasRestantes, items, uncategorizedCents };
  }

  // ---------- Movimientos ----------
  async function loadMovements({ year, month, now = clock(), limit = 50, text, accountId, categoryId, minCents, maxCents, state } = {}) {
    const mr = year && month ? monthRange(year, month) : monthRangeOf(now);
    const [lk, page, reviewIds, totals] = await Promise.all([
      lookups(),
      q.listMovementsPage(db, { from: mr.start, to: mr.end, text, accountId, categoryId, minCents, maxCents, state, limit }),
      q.openReviewIds(db),
      repo.movements.periodSummary(db, { from: mr.start, to: mr.end }),
    ]);
    const groups = groupByDay(page.rows, { categories: lk.categories, accounts: lk.accounts, reviewIds, now });
    return {
      groups, total: page.total, shown: page.rows.length, hasMore: page.hasMore,
      totals: { spendCents: totals.spend_cents, incomeCents: totals.income_cents },
      filtersActive: Boolean(text || accountId != null || categoryId != null || minCents != null || maxCents != null || (state && state !== 'activos')),
    };
  }

  async function filterOptions() {
    const lk = await lookups();
    return {
      accounts: accountItems(lk.accList),
      categories: lk.catList.filter((c) => !c.archived).map((c) => ({ id: c.id, label: c.name, kind: c.kind, colorIndex: colorIndexOf(c) })),
    };
  }

  async function getMovementDetail(id, { now = clock() } = {}) {
    const [m, lk, history, sources, reviews] = await Promise.all([
      repo.movements.getMovement(db, id), lookups(), repo.movements.listHistory(db, id), q.sourcesFor(db, id), repo.reviewItems.reviewItemsForMovement(db, id),
    ]);
    if (!m) return null;
    const hctx = { categories: lk.categories, accounts: lk.accounts };
    const reviewIds = new Set(reviews.filter((r) => !r.resolved_at).map(() => id));
    const legs = m.transfer_group_id ? (await repo.movements.listTransferLegs(db, m.transfer_group_id)).filter((x) => x.id !== id) : [];
    return {
      movement: m,
      row: toRow(m, { categories: lk.categories, accounts: lk.accounts, reviewIds, now }),
      when: `${dayLabel(m.occurred_at, now)} ${timeLabel(m.occurred_at)}`,
      account: m.account_id != null ? lk.accounts.get(m.account_id) ?? null : null,
      category: m.category_id != null ? lk.categories.get(m.category_id) ?? null : null,
      history: history.map((h) => describeHistory(h, hctx)).reverse(),
      sources,
      openReasons: reviews.filter((r) => !r.resolved_at).flatMap((r) => r.reasons),
      legs: legs.map((l) => ({ id: l.id, accountName: lk.accounts.get(l.account_id)?.name ?? 'Sin cuenta', direction: l.direction, amountCents: l.amount_cents })),
      accounts: accountItems(lk.accList),
      expenseCategories: await categoryItems('expense'),
      splitCategories: lk.catList.filter((c) => !c.archived && c.kind === 'expense').map((c) => ({ id: c.id, name: c.name })),
    };
  }

  /** Edita lo que el usuario puede tocar; devuelve el movimiento y, si procede, una sugerencia de regla. */
  async function editMovement(id, f, { now = clock() } = {}) {
    const cur = await repo.movements.getMovement(db, id);
    if (!cur) throw new Error('El movimiento ya no existe.');
    const ch = {};
    if (f.merchant !== undefined) {
      const text = String(f.merchant).trim();
      ch.merchant_norm = text ? normalizeMerchant(text) || text.toUpperCase() : null;
      if (cur.source === 'manual' || cur.merchant_raw == null) ch.merchant_raw = text || null;
    }
    if (f.categoryId !== undefined) ch.category_id = f.categoryId;
    if (f.notes !== undefined) ch.notes = String(f.notes).trim() || null;
    if (f.accountId !== undefined) ch.account_id = f.accountId;
    if (f.amountCents !== undefined) ch.amount_cents = requireCents(f.amountCents);
    if (f.occurredAt !== undefined) ch.occurred_at = f.occurredAt;
    if (f.isSaving !== undefined) ch.is_saving = f.isSaving ? 1 : 0;
    const movement = await repo.movements.updateMovement(db, id, ch, { actor: 'user', now });
    let suggestion = null;
    if (ch.category_id != null && movement.merchant_norm) suggestion = await ruleSuggestionFor(movement.merchant_norm);
    return { movement, suggestion };
  }
  async function setTags(id, names) {
    const cur = (await repo.movements.getMovement(db, id)).tags.map((t) => t.name);
    const next = [...new Set(names.map((n) => String(n).trim()).filter(Boolean))];
    for (const n of next) if (!cur.includes(n)) await repo.movements.addTag(db, id, n);
    for (const n of cur) if (!next.includes(n)) await repo.movements.removeTag(db, id, n);
    return next;
  }
  const splitMovement = (id, parts, { now = clock() } = {}) => repo.movements.splitMovement(db, id, parts, { actor: 'user', now });
  const unsplitMovement = (id, { now = clock() } = {}) => repo.movements.unsplitMovement(db, id, { actor: 'user', now });

  /** "Eliminar" = marcar como eliminado (reversible). Devuelve lo necesario para deshacer. */
  async function softDelete(id, { resolution = 'deleted', now = clock() } = {}) {
    const m = await repo.movements.getMovement(db, id);
    if (!m) throw new Error('El movimiento ya no existe.');
    const legs = m.transfer_group_id ? await repo.movements.listTransferLegs(db, m.transfer_group_id) : [m];
    const items = [];
    const reviewIds = [];
    for (const l of legs) {
      if (l.status === 'reversed') continue;
      for (const r of await repo.reviewItems.reviewItemsForMovement(db, l.id)) if (!r.resolved_at) reviewIds.push(r.id);
      await q.resolveOpenReviewsFor(db, l.id, resolution, now);
      await repo.movements.updateMovement(db, l.id, { status: 'reversed' }, { actor: 'user', now });
      items.push({ id: l.id, prevStatus: l.status });
    }
    return { items, reviewIds };
  }
  async function restore(undo, { now = clock() } = {}) {
    for (const it of undo.items) await repo.movements.updateMovement(db, it.id, { status: it.prevStatus }, { actor: 'user', now });
    for (const rid of undo.reviewIds || []) await db.exec('UPDATE review_items SET resolved_at = NULL, resolution = NULL WHERE id = ?', [rid]);
    return true;
  }

  async function createManual(input, { now = clock() } = {}) {
    const amount = requireCents(input.amountCents);
    const text = String(input.text ?? '').trim();
    const occurred_at = input.occurredAt ?? now;
    if (input.type === 'transfer') {
      if (input.accountId == null || input.toAccountId == null) throw new RangeError('Elige la cuenta de origen y la de destino.');
      if (input.accountId === input.toAccountId) throw new RangeError('El origen y el destino deben ser cuentas distintas.');
      return repo.movements.createTransfer(db, { from_account_id: input.accountId, to_account_id: input.toAccountId, amount_cents: amount, occurred_at, is_saving: !!input.isSaving, description: text || null });
    }
    if (input.accountId == null) throw new RangeError('Elige una cuenta.');
    const base = { account_id: input.accountId, amount_cents: amount, occurred_at, source: 'manual', status: 'confirmed', merchant_raw: text || null, merchant_norm: text ? normalizeMerchant(text) || text.toUpperCase() : null };
    if (input.type === 'income') {
      if (input.incomeType === 'refund') return repo.movements.insertMovement(db, { ...base, kind: 'refund', direction: 'in', category_id: input.categoryId ?? null });
      return repo.movements.insertMovement(db, { ...base, kind: 'income', direction: 'in', income_type: input.incomeType || 'other' });
    }
    return repo.movements.insertMovement(db, { ...base, kind: 'expense', direction: 'out', category_id: input.categoryId ?? null });
  }
  async function captureOptions() {
    const lk = await lookups();
    const liquid = accountItems(lk.accList);
    const pref = liquid.find((a) => a.kind === 'debit') || liquid.find((a) => LIQUID.has(a.kind)) || liquid[0] || null;
    return { accounts: liquid, defaultAccountId: pref ? pref.id : null, expenseCategories: await categoryItems('expense'), incomeTypes: INCOME_CHOICES };
  }

  /** Convierte un movimiento en transferencia propia; con cuenta contraparte crea la otra pata enlazada. */
  async function markOwnTransfer(id, { otherAccountId = null, now = clock() } = {}) {
    const m = await repo.movements.getMovement(db, id);
    if (!m) throw new Error('El movimiento ya no existe.');
    const other = otherAccountId != null ? await repo.accounts.getAccount(db, otherAccountId) : null;
    if (otherAccountId != null && !other) throw new Error('La cuenta elegida no existe.');
    if (other && other.id === m.account_id) throw new RangeError('La contraparte debe ser otra cuenta.');
    const kind = other && other.kind === 'credit' && m.direction === 'out' ? 'card_payment' : 'transfer';
    const group = other ? globalThis.crypto.randomUUID() : null;
    const saving = other && other.kind === 'savings' ? 1 : m.is_saving;
    const hist = (field, o, n) => ({ sql: 'INSERT INTO movement_history (movement_id, ts, field, old_value, new_value, actor) VALUES (?, ?, ?, ?, ?, ?)', params: [id, now, field, o == null ? null : String(o), n == null ? null : String(n), 'user'] });
    const stmts = [
      { sql: "UPDATE movements SET kind = ?, category_id = NULL, income_type = NULL, status = 'confirmed', transfer_group_id = ?, is_saving = ?, updated_at = ? WHERE id = ?", params: [kind, group, saving, now, id] },
      hist('kind', m.kind, kind), ...(m.status !== 'confirmed' ? [hist('status', m.status, 'confirmed')] : []), ...(group ? [hist('transfer_group_id', null, group)] : []),
    ];
    if (other) {
      stmts.push({
        sql: `INSERT INTO movements (kind, status, account_id, direction, amount_cents, occurred_at, captured_at, date_confidence, source, is_saving, transfer_group_id, created_at, updated_at)
              VALUES (?, 'confirmed', ?, ?, ?, ?, ?, 'high', 'manual', ?, ?, ?, ?)`,
        params: [kind, other.id, m.direction === 'out' ? 'in' : 'out', m.amount_cents, m.occurred_at, now, saving, group, now, now],
      });
    }
    await db.transaction(stmts);
    await q.resolveOpenReviewsFor(db, id, 'own_transfer', now);
    return repo.movements.getMovement(db, id);
  }

  // ---------- Reglas ----------
  async function ruleSuggestionFor(merchantNorm) {
    const [corr, rules] = await Promise.all([q.userCorrections(db), repo.rules.listRules(db)]);
    const hit = suggestRules({ corrections: corr, rules }).find((s) => s.match.merchantEquals === merchantNorm);
    if (!hit) return null;
    const cat = await repo.categories.getCategory(db, hit.action.setCategoryId);
    return { ...hit, categoryName: cat?.name ?? '' };
  }
  /** Crea la regla "comercio → categoría" (o tipo de ingreso) y la aplica a los pendientes del mismo comercio. */
  async function createRuleFromMovement(id, { categoryId = null, incomeType = null, now = clock() } = {}) {
    const m = await repo.movements.getMovement(db, id);
    if (!m) throw new Error('El movimiento ya no existe.');
    if (!m.merchant_norm) throw new RangeError('Este movimiento no tiene comercio; no se puede crear una regla.');
    const action = {};
    if (categoryId != null) action.setCategoryId = categoryId;
    if (incomeType && incomeType !== 'refund') action.setIncomeType = incomeType;
    if (!Object.keys(action).length) throw new RangeError('Elige una categoría para la regla.');
    const rule = await repo.rules.createRule(db, { match: { merchantEquals: m.merchant_norm }, action, source: 'user' });
    let applied = 0;
    if (categoryId != null) {
      for (const r of await q.sameMerchantUncategorized(db, m.merchant_norm)) {
        await repo.movements.updateMovement(db, r.id, { category_id: categoryId }, { actor: 'rule', now });
        await repo.rules.recordRuleHit(db, rule.id, now);
        applied++;
      }
    }
    return { rule, applied };
  }
  async function createLearnedRule(suggestion) {
    return repo.rules.createRule(db, { match: suggestion.match, action: suggestion.action, source: 'learned' });
  }
  async function listRules() {
    const [rules, lk] = await Promise.all([repo.rules.listRules(db), lookups()]);
    return {
      rules: rules.map((r) => ({ ...r, sentence: ruleSentence(r, lk), sourceLabel: RULE_SOURCE_LABEL[r.source] || r.source })),
      categories: lk.catList.filter((c) => !c.archived && c.kind === 'expense').map((c) => ({ id: c.id, name: c.name })),
    };
  }
  const setRuleEnabled = (id, enabled) => repo.rules.updateRule(db, id, { enabled });
  const updateRuleCategory = async (id, categoryId, merchant) => {
    const r = await repo.rules.getRule(db, id);
    const match = { ...r.match };
    if (merchant !== undefined && merchant !== null && (match.merchantEquals !== undefined || match.merchantContains === undefined)) {
      const t = String(merchant).trim();
      if (!t) throw new RangeError('El comercio no puede quedar vacío.');
      if (match.merchantContains !== undefined && match.merchantEquals === undefined) match.merchantContains = t; else match.merchantEquals = normalizeMerchant(t) || t.toUpperCase();
    }
    return repo.rules.updateRule(db, id, { match, action: { ...r.action, setCategoryId: categoryId } });
  };
  const deleteRule = (id) => repo.rules.deleteRule(db, id);

  // ---------- Revisión ----------
  async function loadReviewQueue({ now = clock() } = {}) {
    const [rev, unc, lk] = await Promise.all([q.openReviewRows(db), q.uncategorizedExpenses(db), lookups()]);
    const cats = await categoryItems('expense');
    const strip = (r) => { const { review_id, reasons_json, review_opened_at, reasons, ...m } = r; return m; };
    const raw = [
      ...rev.map((r) => ({ kind: 'review', reviewId: r.review_id, reasons: r.reasons, movement: strip(r) })),
      ...unc.map((m) => ({ kind: 'uncategorized', reviewId: null, reasons: ['uncategorized'], movement: m })),
    ];
    const items = [];
    for (const it of raw) {
      const m = it.movement;
      const suggestedCategoryId = m.category_id ?? (await q.suggestCategoryFor(db, m.merchant_norm));
      const acc = m.account_id != null ? lk.accounts.get(m.account_id) : null;
      items.push({
        ...it,
        isIncome: m.direction === 'in' && (m.kind === 'income' || m.kind === 'refund'),
        merchant: toRow(m, { categories: lk.categories, accounts: lk.accounts, now }).merchant,
        meta: `${dayLabel(m.occurred_at, now)} ${timeLabel(m.occurred_at)} · ${acc ? acc.name : 'Sin cuenta'}`,
        reasonText: reasonsSummary(it.reasons),
        needsAccount: m.account_id == null,
        suggestedCategoryId,
        canRule: Boolean(m.merchant_norm),
      });
    }
    return { items, categories: cats, accounts: accountItems(lk.accList), incomeTypes: INCOME_CHOICES };
  }

  /** Confirma una tarjeta de revisión con las elecciones del usuario. */
  async function confirmReview(item, { categoryId, accountId, incomeType, now = clock() } = {}) {
    const m = item.movement;
    const ch = {};
    if (item.isIncome && m.kind === 'income' && m.income_type === 'unclassified' && incomeType) {
      if (incomeType === 'refund') { ch.kind = 'refund'; ch.income_type = null; } else ch.income_type = incomeType;
    }
    if (!item.isIncome && categoryId != null && categoryId !== m.category_id) ch.category_id = categoryId;
    if (accountId != null && m.account_id == null) ch.account_id = accountId;
    if (m.status !== 'confirmed') ch.status = 'confirmed';
    const movement = await repo.movements.updateMovement(db, m.id, ch, { actor: 'user', now });
    await q.resolveOpenReviewsFor(db, m.id, 'confirmed', now);
    const suggestion = ch.category_id != null && movement.merchant_norm ? await ruleSuggestionFor(movement.merchant_norm) : null;
    return { movement, suggestion };
  }
  const markDuplicate = (item, { now = clock() } = {}) => softDelete(item.movement.id, { resolution: 'duplicate', now });

  // ---------- Cuentas ----------
  async function loadAccounts({ includeArchived = false } = {}) {
    const list = await repo.accounts.listAccounts(db, { includeArchived });
    const active = list.filter((a) => !a.archived);
    const sum = (f) => active.filter(f).reduce((t, a) => t + a.balance_cents, 0);
    return {
      accounts: list.map((a) => ({ ...a, kindLabel: ACCOUNT_KIND_LABEL[a.kind] || a.kind })),
      totals: { disponibleCents: sum((a) => LIQUID.has(a.kind)), ahorroCents: sum((a) => a.kind === 'savings'), deudaCents: -sum((a) => a.kind === 'credit') },
    };
  }
  async function loadAccountDetail(id, { now = clock() } = {}) {
    const acc = await repo.accounts.getAccount(db, id);
    if (!acc) return null;
    const [aliases, lk, reviewIds] = await Promise.all([repo.accounts.listAliases(db, id), lookups(), q.openReviewIds(db)]);
    const page = await q.listMovementsPage(db, { accountId: id, limit: 20 });
    return {
      account: { ...acc, kindLabel: ACCOUNT_KIND_LABEL[acc.kind] || acc.kind }, aliases,
      groups: groupByDay(page.rows, { categories: lk.categories, accounts: lk.accounts, reviewIds, now }), total: page.total,
    };
  }
  const saveAccount = (id, f) => repo.accounts.updateAccount(db, id, f);
  async function createAccount(a, { now = clock() } = {}) {
    const { accounts, reassigned } = await setupAccounts([a], { now });
    return { account: accounts[0], reassigned };
  }
  async function addAlias(accountId, last4) {
    const al = await repo.accounts.addAlias(db, accountId, { last4, label: 'Tarjeta' });
    const reassigned = await reassignUnmapped();
    return { alias: al, reassigned };
  }
  const removeAlias = (aliasId) => repo.accounts.removeAlias(db, aliasId);
  const archiveAccount = (id, archived = true) => repo.accounts.archiveAccount(db, id, archived);
  /** Conciliación: crea un movimiento `adjustment` por la diferencia entre lo calculado y lo real. */
  async function reconcile(id, realBalanceCents, { now = clock() } = {}) {
    if (!Number.isSafeInteger(realBalanceCents)) throw new RangeError('Escribe el saldo real.');
    const acc = await repo.accounts.getAccount(db, id);
    if (!acc) throw new Error('La cuenta no existe.');
    const diff = realBalanceCents - acc.balance_cents;
    if (diff === 0) return { adjusted: false, diffCents: 0, account: acc };
    const movement = await repo.movements.insertMovement(db, {
      kind: 'adjustment', status: 'confirmed', account_id: id, direction: diff > 0 ? 'in' : 'out', amount_cents: Math.abs(diff),
      description: 'Ajuste de conciliación', occurred_at: now, captured_at: now, source: 'manual',
    });
    return { adjusted: true, diffCents: diff, movement, account: await repo.accounts.getAccount(db, id) };
  }

  // ---------- Ajustes, salud, respaldo ----------
  async function loadSettings() {
    const s = await repo.settings.getAllSettings(db);
    const lock = callNative(native, 'isLockEnabled');
    return {
      capCents: s.monthly_cap_cents, goalCents: s.savings_goal_cents, incomeCents: s.expected_income_cents,
      lockEnabled: lock && lock.ok ? !!lock.enabled : s.lock_enabled === true, lockAvailable: typeof native?.setLockEnabled === 'function',
      prefs: await getPrefs(), suggestedCapCents: Math.max(0, s.expected_income_cents - s.savings_goal_cents),
    };
  }
  async function saveBudget({ capCents, goalCents, incomeCents }) {
    for (const [k, v] of [['monthly_cap_cents', capCents], ['savings_goal_cents', goalCents], ['expected_income_cents', incomeCents]]) {
      if (v === undefined) continue;
      if (!Number.isSafeInteger(v) || v < 0) throw new RangeError('Escribe importes válidos.');
      await repo.settings.setSetting(db, k, v);
    }
    return loadSettings();
  }
  async function setLock(on) {
    await repo.settings.setSetting(db, 'lock_enabled', !!on);
    callNative(native, 'setLockEnabled', !!on);
    return !!on;
  }
  async function backup() {
    const r = native && typeof native.backupDb === 'function' ? callNative(native, 'backupDb') : await db.backup();
    if (!r || r.ok === false) throw new Error(r?.message || 'No se pudo crear el respaldo.');
    return { path: r.path ?? null };
  }
  async function loadHealth({ now = clock() } = {}) {
    const status = callNative(native, 'listenerStatus');
    const [counts, failed] = await Promise.all([q.rawCounts(db), q.failedRaws(db)]);
    return {
      now, status, state: captureState(status, now), counts, failed,
      lastNotice: counts.lastPostedAt ?? status?.lastPostedAt ?? null, canOpenSettings: typeof native?.openNotificationAccessSettings === 'function',
    };
  }
  const openSetting = (which) => callNative(native, { notifications: 'openNotificationAccessSettings', autostart: 'openAutostartSettings', battery: 'openBatterySettings' }[which]);
  async function retryRaw(id, { now = clock() } = {}) {
    await q.setRawProcessed(db, id, null, null);
    return processNow({ now });
  }
  const dismissRaw = (id, { now = clock() } = {}) => q.setRawProcessed(db, id, now, 'ignored');
  async function retryAllFailed({ now = clock() } = {}) {
    for (const r of await q.failedRaws(db, 100)) await q.setRawProcessed(db, r.id, null, null);
    return processNow({ now, limit: 200 });
  }

  // ---------- Asistente ----------
  async function ask(question, { now = clock() } = {}) {
    const s = await repo.settings.getAllSettings(db);
    const out = await answerQuestion(question, {
      now,
      providers: {
        movements: (range) => q.monthMovements(db, range),
        categories: () => repo.categories.listCategories(db),
        settings: () => ({ capCents: s.monthly_cap_cents, expectedIncomeCents: s.expected_income_cents, savingsGoalCents: s.savings_goal_cents }),
      },
    });
    return { ...out, suggestionsList: SUGGESTIONS };
  }

  return {
    mode: 'real', native,
    getPrefs, setPref, needsOnboarding, setupAccounts, finishOnboarding, reassignUnmapped, processNow,
    loadHome, loadBudgetView, loadMovements, filterOptions, getMovementDetail, editMovement, setTags, splitMovement, unsplitMovement,
    softDelete, restore, createManual, captureOptions, markOwnTransfer,
    ruleSuggestionFor, createRuleFromMovement, createLearnedRule, listRules, setRuleEnabled, updateRuleCategory, deleteRule,
    loadReviewQueue, confirmReview, markDuplicate, countReview: () => repo.reviewItems.countOpenReviewItems(db),
    loadAccounts, loadAccountDetail, saveAccount, createAccount, addAlias, removeAlias, archiveAccount, reconcile,
    loadSettings, saveBudget, setLock, backup, loadHealth, openSetting, retryRaw, dismissRaw, retryAllFailed, ask,
    health: () => callNative(native, 'listenerStatus'),
  };
}
