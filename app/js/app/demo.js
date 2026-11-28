// MODO DEMOSTRACIÓN (solo con ?demo=1 y sin puente del teléfono): servicios en memoria con datos FICTICIOS.
// Misma interfaz que createServices(); nada se guarda. Sirve para ver las pantallas en un navegador de escritorio.
import { computeHomeSummary } from '../ledger/summary.js';
import { answerQuestion } from '../ledger/assistant.js';
import { normalizeMerchant } from '../ledger/rules.js';
import { dayRange, daysInMonth, localParts, monthRange, monthRangeOf, DAY_MS } from '../ledger/time.js';
import { ACCOUNT_KIND_LABEL, captureState, colorIndexOf, dayLabel, groupByDay, reasonsSummary, ruleSentence, timeLabel, toRow, describeHistory, RULE_SOURCE_LABEL } from './lib.js';
import { INCOME_CHOICES } from './services.js';

export const DEMO_LABEL = 'DEMO';

export function createDemoServices({ clock = () => Date.now() } = {}) {
  const t0 = clock();
  const ago = (h) => t0 - h * 3600000;
  const CATS = ['Comida', 'Restaurantes', 'Súper', 'Transporte', 'Gasolina', 'Ropa', 'Suscripciones', 'Servicios', 'Salud', 'Ocio'].map((name, i) => ({ id: i + 1, name, kind: 'expense', color_token: `cat-${i + 1}`, archived: 0 }));
  const accounts = [
    { id: 1, name: 'BBVA débito (demo)', kind: 'debit', bank: 'bbva', last4: '1428', opening_balance_cents: 1200000, archived: 0 },
    { id: 2, name: 'Efectivo', kind: 'cash', last4: null, opening_balance_cents: 150000, archived: 0 },
    { id: 3, name: 'Ahorro (demo)', kind: 'savings', last4: '9001', opening_balance_cents: 800000, archived: 0 },
  ];
  let nextId = 100;
  const base = { has_splits: 0, is_saving: 0, transfer_group_id: null, refund_of: null, income_type: null, notes: null, source: 'manual', captured_at: t0, date_confidence: 'high', splits: [], tags: [] };
  const mk = (o) => ({ ...base, id: ++nextId, status: 'confirmed', ...o });
  let movs = [
    mk({ kind: 'expense', direction: 'out', account_id: 1, amount_cents: 8600, category_id: 3, merchant_norm: 'OXXO', occurred_at: ago(2) }),
    mk({ kind: 'expense', direction: 'out', account_id: 1, amount_cents: 12600, category_id: 4, merchant_norm: 'UBER', occurred_at: ago(5) }),
    mk({ kind: 'expense', direction: 'out', account_id: 1, amount_cents: 20000, category_id: null, merchant_norm: 'CAFEBRERIA', occurred_at: ago(6), source: 'notification', status: 'pending' }),
    mk({ kind: 'expense', direction: 'out', account_id: 1, amount_cents: 18471, category_id: null, merchant_norm: 'SHEIN', merchant_raw: 'EBANX 1*SHEIN1', occurred_at: ago(30), source: 'notification' }),
    mk({ kind: 'expense', direction: 'out', account_id: 1, amount_cents: 150000, category_id: null, occurred_at: ago(50), source: 'notification', status: 'review' }),
    mk({ kind: 'income', direction: 'in', account_id: 1, amount_cents: 50000, income_type: 'unclassified', occurred_at: ago(52), source: 'notification', status: 'review' }),
    mk({ kind: 'income', direction: 'in', account_id: 1, amount_cents: 1800000, income_type: 'salary', merchant_norm: 'NOMINA', occurred_at: ago(24 * 9) }),
    mk({ kind: 'expense', direction: 'out', account_id: 2, amount_cents: 45000, category_id: 1, merchant_norm: 'TIANGUIS', occurred_at: ago(24 * 3) }),
    mk({ kind: 'expense', direction: 'out', account_id: 1, amount_cents: 21900, category_id: 7, merchant_norm: 'NETFLIX', occurred_at: ago(24 * 6) }),
    mk({ kind: 'expense', direction: 'out', account_id: 1, amount_cents: 61000, category_id: 2, merchant_norm: 'LA CASA DE TOÑO', occurred_at: ago(24 * 4) }),
  ];
  const histories = new Map();
  const hist = (id, field, o, n, actor = 'user') => { (histories.get(id) || histories.set(id, []).get(id)).push({ ts: clock(), field, old_value: o == null ? null : String(o), new_value: n == null ? null : String(n), actor }); };
  const prefs = { reduceMotion: false, noGlass: false, theme: 'dark', fontScale: 1 };
  const budget = { capCents: 2000000, goalCents: 1000000, incomeCents: 3000000 };
  let lock = false;
  let rules = [{ id: 1, enabled: 1, priority: 100, source: 'seed', hits: 4, match: { merchantEquals: 'UBER' }, action: { setCategoryId: 4 } }];
  const lk = () => ({ categories: new Map(CATS.map((c) => [c.id, c])), accounts: new Map(accounts.map((a) => [a.id, a])) });
  const balance = (a) => a.opening_balance_cents + movs.filter((m) => m.account_id === a.id && ['confirmed', 'pending'].includes(m.status)).reduce((s, m) => s + (m.direction === 'in' ? m.amount_cents : -m.amount_cents), 0);
  const accView = (a) => ({ ...a, balance_cents: balance(a), kindLabel: ACCOUNT_KIND_LABEL[a.kind] || a.kind });
  const reviewable = (m) => m.status === 'review' || (m.kind === 'expense' && m.category_id == null && m.status !== 'reversed' && !m.has_splits);
  const catItems = () => CATS.map((c) => ({ id: c.id, label: c.name, colorIndex: colorIndexOf(c) }));
  const accItems = () => accounts.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name, kind: a.kind, last4: a.last4, balanceCents: balance(a) }));
  const get = (id) => movs.find((m) => m.id === id);
  const touch = (m, ch) => { for (const [k, v] of Object.entries(ch)) { if (m[k] !== v) hist(m.id, k, m[k], v); m[k] = v; } };

  return {
    mode: 'demo', native: null,
    getPrefs: async () => ({ ...prefs }), setPref: async (k, v) => { prefs[k] = v; return { ...prefs }; },
    needsOnboarding: async () => false, setupAccounts: async () => ({ accounts: [], reassigned: { assigned: 0 } }), finishOnboarding: async () => true,
    reassignUnmapped: async () => ({ assigned: 0 }), processNow: async () => ({ parsed: 0 }),
    async loadHome({ now = clock() } = {}) {
      const range = monthRangeOf(now); const p = localParts(now);
      const s = computeHomeSummary({ range, now, capCents: budget.capCents, expectedIncomeCents: budget.incomeCents, savingsGoalCents: budget.goalCents, movements: movs });
      const today = dayRange(now); const ctx = { ...lk(), now };
      return {
        year: p.y, month: p.m, budgetCents: s.tope, spentCents: s.gastadoCents, daysTotal: daysInMonth(p.y, p.m), dayOfMonth: p.d, committedCents: 0,
        incomeInCents: s.ingresosDelMes, incomeExpectedCents: budget.incomeCents,
        todayRows: movs.filter((m) => m.occurred_at >= today.start && m.occurred_at < today.end && m.status !== 'reversed').sort((a, b) => b.occurred_at - a.occurred_at).map((m) => toRow(m, ctx)),
        todaySubtotalCents: s.gastosDeHoy, uncategorized: { count: s.sinCategoria.count, cents: s.sinCategoria.totalCents },
        toReview: movs.filter((m) => m.status === 'review').length, upcoming: [],
        extras: { disponibleCents: accounts.filter((a) => a.kind !== 'savings').reduce((t, a) => t + balance(a), 0), porClasificar: s.porClasificar, ahorradoCents: s.ahorradoCents, quedaCents: s.quedaCents, hasAccounts: true },
      };
    },
    async loadBudgetView({ now = clock() } = {}) {
      const range = monthRangeOf(now); const p = localParts(now);
      const s = computeHomeSummary({ range, now, capCents: budget.capCents, expectedIncomeCents: budget.incomeCents, savingsGoalCents: budget.goalCents, movements: movs });
      const items = []; let un = 0;
      for (const [k, v] of Object.entries(s.gastoPorCategoria)) { if (v <= 0) continue; if (k === 'none') un = v; else { const c = CATS.find((x) => x.id === Number(k)); items.push({ id: c.id, label: c.name, valueCents: v, colorIndex: colorIndexOf(c) }); } }
      return { year: p.y, month: p.m, capCents: s.tope, spentCents: s.gastadoCents, quedaCents: s.quedaCents, daysLeft: s.diasRestantes, items, uncategorizedCents: un };
    },
    async loadMovements({ year, month, now = clock(), limit = 50, text, accountId, categoryId, minCents, maxCents, state } = {}) {
      const r = year && month ? monthRange(year, month) : monthRangeOf(now);
      const t = String(text || '').toLowerCase();
      let list = movs.filter((m) => m.occurred_at >= r.start && m.occurred_at < r.end)
        .filter((m) => !t || `${m.merchant_norm || ''} ${m.merchant_raw || ''} ${m.notes || ''}`.toLowerCase().includes(t))
        .filter((m) => accountId == null || m.account_id === accountId).filter((m) => categoryId == null || m.category_id === categoryId)
        .filter((m) => minCents == null || m.amount_cents >= minCents).filter((m) => maxCents == null || m.amount_cents <= maxCents)
        .filter((m) => ({ revisar: m.status === 'review', pendientes: m.status === 'pending', sin_categoria: m.kind === 'expense' && m.category_id == null && m.status !== 'reversed', eliminados: m.status === 'reversed' }[state] ?? m.status !== 'reversed'))
        .sort((a, b) => b.occurred_at - a.occurred_at);
      const total = list.length; list = list.slice(0, limit);
      const ctx = { ...lk(), reviewIds: new Set(movs.filter((m) => m.status === 'review').map((m) => m.id)), now };
      const inMonth = movs.filter((m) => m.occurred_at >= r.start && m.occurred_at < r.end && ['confirmed', 'pending'].includes(m.status));
      return { groups: groupByDay(list, ctx), total, shown: list.length, hasMore: total > list.length,
        totals: { spendCents: inMonth.filter((m) => m.kind === 'expense').reduce((s, m) => s + m.amount_cents, 0), incomeCents: inMonth.filter((m) => m.kind === 'income' && ['salary', 'other'].includes(m.income_type)).reduce((s, m) => s + m.amount_cents, 0) },
        filtersActive: Boolean(text || accountId != null || categoryId != null || minCents != null || maxCents != null || (state && state !== 'activos')) };
    },
    filterOptions: async () => ({ accounts: accItems(), categories: CATS.map((c) => ({ id: c.id, label: c.name, kind: 'expense', colorIndex: colorIndexOf(c) })) }),
    async getMovementDetail(id, { now = clock() } = {}) {
      const m = get(id); if (!m) return null; const l = lk();
      return { movement: { ...m }, row: toRow(m, { ...l, now }), when: `${dayLabel(m.occurred_at, now)} ${timeLabel(m.occurred_at)}`, account: l.accounts.get(m.account_id) ?? null, category: l.categories.get(m.category_id) ?? null,
        history: (histories.get(id) || []).map((h) => describeHistory({ ...h, movement_id: id }, l)).reverse(),
        sources: m.source === 'notification' ? [{ id: 1, post_time: m.occurred_at, title: 'DEMO', text: `Aviso de demostración por ${m.merchant_raw || m.merchant_norm || 'un cargo'}` }] : [],
        openReasons: m.status === 'review' ? ['low_confidence'] : [], legs: [], accounts: accItems(), expenseCategories: catItems(), splitCategories: CATS.map((c) => ({ id: c.id, name: c.name })) };
    },
    async editMovement(id, f) {
      const m = get(id); const ch = {};
      if (f.merchant !== undefined) ch.merchant_norm = f.merchant.trim() ? normalizeMerchant(f.merchant) || f.merchant.toUpperCase() : null;
      if (f.categoryId !== undefined) ch.category_id = f.categoryId; if (f.notes !== undefined) ch.notes = f.notes || null; if (f.accountId !== undefined) ch.account_id = f.accountId;
      if (f.amountCents !== undefined) ch.amount_cents = f.amountCents; if (f.isSaving !== undefined) ch.is_saving = f.isSaving ? 1 : 0;
      touch(m, ch); return { movement: { ...m }, suggestion: null };
    },
    async setTags(id, names) { get(id).tags = names.map((n) => String(n).trim()).filter(Boolean).map((name, i) => ({ id: i, name })); return names; },
    async splitMovement(id, parts) { const m = get(id); m.has_splits = 1; m.splits = parts.map((p) => ({ ...p })); hist(id, 'splits', null, 'x'); return { ...m }; },
    async unsplitMovement(id) { const m = get(id); m.has_splits = 0; m.splits = []; return { ...m }; },
    async softDelete(id) { const m = get(id); const prev = m.status; touch(m, { status: 'reversed' }); return { items: [{ id, prevStatus: prev }], reviewIds: [] }; },
    async restore(u) { for (const it of u.items) touch(get(it.id), { status: it.prevStatus }); return true; },
    async createManual(i) {
      if (!(i.amountCents > 0)) throw new RangeError('El importe debe ser mayor a cero.');
      const m = mk({ kind: i.type === 'income' ? (i.incomeType === 'refund' ? 'refund' : 'income') : i.type === 'transfer' ? 'transfer' : 'expense', direction: i.type === 'income' ? 'in' : 'out', account_id: i.accountId, amount_cents: i.amountCents, category_id: i.type === 'expense' ? i.categoryId ?? null : null,
        merchant_norm: i.text ? i.text.toUpperCase() : null, income_type: i.type === 'income' && i.incomeType !== 'refund' ? i.incomeType : null, occurred_at: i.occurredAt ?? clock() });
      movs.unshift(m); return m;
    },
    captureOptions: async () => ({ accounts: accItems(), defaultAccountId: 1, expenseCategories: catItems(), incomeTypes: INCOME_CHOICES }),
    async markOwnTransfer(id) { touch(get(id), { kind: 'transfer', category_id: null, status: 'confirmed' }); return { ...get(id) }; },
    ruleSuggestionFor: async () => null,
    async createRuleFromMovement(id, { categoryId }) {
      const m = get(id); if (!m.merchant_norm) throw new RangeError('Este movimiento no tiene comercio; no se puede crear una regla.');
      const rule = { id: ++nextId, enabled: 1, priority: 100, source: 'user', hits: 0, match: { merchantEquals: m.merchant_norm }, action: { setCategoryId: categoryId } };
      rules.push(rule); let applied = 0;
      for (const x of movs) if (x.merchant_norm === m.merchant_norm && x.category_id == null && x.kind === 'expense' && x.id !== id) { touch(x, { category_id: categoryId }); applied++; }
      return { rule, applied };
    },
    createLearnedRule: async (s) => { const r = { id: ++nextId, enabled: 1, priority: 100, source: 'learned', hits: 0, match: s.match, action: s.action }; rules.push(r); return r; },
    listRules: async () => ({ rules: rules.map((r) => ({ ...r, sentence: ruleSentence(r, lk()), sourceLabel: RULE_SOURCE_LABEL[r.source] })), categories: CATS.map((c) => ({ id: c.id, name: c.name })) }),
    setRuleEnabled: async (id, on) => { rules.find((r) => r.id === id).enabled = on ? 1 : 0; },
    updateRuleCategory: async (id, cat, merchant) => { const r = rules.find((x) => x.id === id); r.action = { ...r.action, setCategoryId: cat }; if (merchant) r.match = { merchantEquals: merchant.toUpperCase() }; return r; },
    deleteRule: async (id) => { rules = rules.filter((r) => r.id !== id); },
    async loadReviewQueue({ now = clock() } = {}) {
      const l = lk();
      const items = movs.filter(reviewable).map((m) => ({
        kind: m.status === 'review' ? 'review' : 'uncategorized', reviewId: m.status === 'review' ? m.id : null, reasons: [m.status === 'review' ? (m.kind === 'income' ? 'unclassified_income' : 'no_merchant') : 'uncategorized'], movement: m,
        isIncome: m.direction === 'in', merchant: toRow(m, { ...l, now }).merchant, meta: `${dayLabel(m.occurred_at, now)} ${timeLabel(m.occurred_at)} · ${l.accounts.get(m.account_id)?.name ?? 'Sin cuenta'}`,
        reasonText: reasonsSummary([m.status === 'review' ? (m.kind === 'income' ? 'unclassified_income' : 'no_merchant') : 'uncategorized']), needsAccount: false, suggestedCategoryId: null, canRule: Boolean(m.merchant_norm),
      }));
      return { items, categories: catItems(), accounts: accItems(), incomeTypes: INCOME_CHOICES };
    },
    async confirmReview(item, { categoryId, incomeType }) {
      const m = get(item.movement.id); const ch = { status: 'confirmed' };
      if (categoryId != null && !item.isIncome) ch.category_id = categoryId;
      if (incomeType) { if (incomeType === 'refund') ch.kind = 'refund'; else ch.income_type = incomeType; }
      touch(m, ch); return { movement: { ...m }, suggestion: null };
    },
    markDuplicate: async (item) => demoDelete(item.movement.id),
    countReview: async () => movs.filter((m) => m.status === 'review').length,
    loadAccounts: async ({ includeArchived = false } = {}) => {
      const list = accounts.filter((a) => includeArchived || !a.archived).map(accView);
      const sum = (f) => list.filter((a) => !a.archived && f(a)).reduce((t, a) => t + a.balance_cents, 0);
      return { accounts: list, totals: { disponibleCents: sum((a) => ['cash', 'debit', 'checking'].includes(a.kind)), ahorroCents: sum((a) => a.kind === 'savings'), deudaCents: 0 } };
    },
    async loadAccountDetail(id, { now = clock() } = {}) {
      const a = accounts.find((x) => x.id === id); if (!a) return null;
      const list = movs.filter((m) => m.account_id === id && m.status !== 'reversed').sort((x, y) => y.occurred_at - x.occurred_at).slice(0, 20);
      return { account: accView(a), aliases: a.last4 ? [{ id: 1, last4: a.last4, label: 'Cuenta' }] : [], groups: groupByDay(list, { ...lk(), now }), total: list.length };
    },
    saveAccount: async (id, f) => Object.assign(accounts.find((a) => a.id === id), f),
    createAccount: async (a) => { const acc = { id: ++nextId, name: a.name, kind: a.kind, last4: a.last4 || null, opening_balance_cents: a.balanceCents || 0, archived: 0 }; accounts.push(acc); return { account: acc, reassigned: { assigned: 0 } }; },
    addAlias: async () => ({ alias: {}, reassigned: { assigned: 0 } }), removeAlias: async () => {},
    archiveAccount: async (id, v = true) => { accounts.find((a) => a.id === id).archived = v ? 1 : 0; },
    async reconcile(id, real, { now = clock() } = {}) {
      const a = accounts.find((x) => x.id === id); const diff = real - balance(a); if (!diff) return { adjusted: false, diffCents: 0 };
      const m = mk({ kind: 'adjustment', direction: diff > 0 ? 'in' : 'out', account_id: id, amount_cents: Math.abs(diff), occurred_at: now, description: 'Ajuste de conciliación' }); movs.unshift(m);
      return { adjusted: true, diffCents: diff, movement: m, account: accView(a) };
    },
    loadSettings: async () => ({ ...budget, lockEnabled: lock, lockAvailable: false, prefs: { ...prefs }, suggestedCapCents: budget.incomeCents - budget.goalCents }),
    saveBudget: async (b) => { Object.assign(budget, b); return { ...budget }; }, setLock: async (on) => { lock = !!on; return lock; },
    backup: async () => ({ path: '(demostración: no se guardó nada)' }),
    loadHealth: async ({ now = clock() } = {}) => { const status = { enabledInSettings: true, connectedNow: true, lastConnectedAt: now - 3600000, lastDisconnectedAt: 0, lastPostedAt: now - 1800000 };
      return { now, status, state: captureState(status, now), counts: { total: 12, parsed: 11, failed: 1, ignored: 0, pendiente: 0 }, failed: [{ id: 1, post_time: now - DAY_MS, title: 'BBVA', text: 'Texto de demostración que no se pudo interpretar', big_text: null, redacted: 0 }], lastNotice: status.lastPostedAt, canOpenSettings: false }; },
    openSetting: () => null, retryRaw: async () => ({ parsed: 0 }), dismissRaw: async () => {}, retryAllFailed: async () => ({ parsed: 0 }),
    async ask(question, { now = clock() } = {}) {
      return answerQuestion(question, { now, providers: { movements: async (r) => movs.filter((m) => m.occurred_at >= r.start && m.occurred_at < r.end), categories: () => CATS, settings: () => ({ capCents: budget.capCents, expectedIncomeCents: budget.incomeCents, savingsGoalCents: budget.goalCents }) } });
    },
    health: () => ({ enabledInSettings: true, connectedNow: true, lastConnectedAt: t0, lastDisconnectedAt: 0, lastPostedAt: t0 }),
  };
  function demoDelete(id) { const m = get(id); const prev = m.status; touch(m, { status: 'reversed' }); return { items: [{ id, prevStatus: prev }], reviewIds: [] }; }
}
