// Utilidades puras de las vistas (sin DOM ni base de datos): etiquetas, fechas, filas y textos en español de México.
import { localParts, localMidnight, startOfLocalDay, DAY_MS } from '../ledger/time.js';
import { formatMXN } from '../core/money.js';
import { amountTextToCents, sanitizeAmountText } from '../ui/format.js';

export const DOW = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
export const MON = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export const ACCOUNT_KIND_LABEL = {
  cash: 'Efectivo', debit: 'Débito', checking: 'Cuenta de cheques', savings: 'Ahorro', credit: 'Tarjeta de crédito',
  investment: 'Inversión', other: 'Otra',
};
export const KIND_LABEL = {
  expense: 'Gasto', income: 'Ingreso', transfer: 'Transferencia', card_payment: 'Pago de tarjeta', refund: 'Reembolso', adjustment: 'Ajuste de saldo',
};
export const INCOME_TYPE_LABEL = { salary: 'Sueldo', refund: 'Reembolso', loan: 'Préstamo', other: 'Otro', unclassified: 'Por clasificar' };
export const STATUS_LABEL = { confirmed: 'Confirmado', pending: 'Pendiente', review: 'Por revisar', reversed: 'Eliminado' };
export const SOURCE_LABEL = { notification: 'Automático (aviso del banco)', manual: 'Manual', import: 'Importado', system: 'Del sistema' };

/** 'cat-7' -> 7 (el componente reduce a 1..8). */
export function colorIndexOf(category) {
  const n = Number(String(category?.color_token ?? '').replace(/\D/g, ''));
  return Number.isInteger(n) && n > 0 ? n : 8;
}

/** Texto principal de la fila: comercio, o una etiqueta según el tipo. */
export function merchantLabel(m) {
  const own = m.merchant_norm || m.merchant_raw || m.description;
  if (own) return own;
  switch (m.kind) {
    case 'transfer': return 'Transferencia propia';
    case 'card_payment': return 'Pago de tarjeta';
    case 'adjustment': return 'Ajuste de saldo';
    case 'income': return 'Abono sin identificar';
    case 'refund': return 'Reembolso';
    default: return m.source === 'notification' ? 'Cargo sin comercio' : 'Gasto';
  }
}

export const dayKey = (ts) => { const p = localParts(ts); return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`; };
export function dayLabel(ts, now) {
  const diff = Math.round((startOfLocalDay(now) - startOfLocalDay(ts)) / DAY_MS);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  const p = localParts(ts);
  const base = `${DOW[p.dow]} ${p.d} ${MON[p.m - 1]}`;
  return base[0].toUpperCase() + base.slice(1);
}
export const timeLabel = (ts) => { const p = localParts(ts); return `${String(p.h).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`; };
export function dateTimeLabel(ts) {
  const p = localParts(ts);
  return `${p.d} ${MON[p.m - 1]} ${p.y}, ${timeLabel(ts)}`;
}
/** 'YYYY-MM-DD' local para <input type=date>. */
export const dateInputValue = (ts) => dayKey(ts);
/** Fecha elegida -> epoch. Hoy conserva la hora actual; otros días, mediodía local. */
export function dateFromInput(text, now) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ''));
  if (!m) return now;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const start = localMidnight(y, mo, d);
  if (startOfLocalDay(now) === start) return now;
  return start + 12 * 3600000;
}

/** Texto tecleado -> centavos enteros o null. */
export const parseMoneyInput = (text) => amountTextToCents(sanitizeAmountText(text));
export const moneyOrDash = (c) => (c == null ? '—' : formatMXN(c));

/** Estado visual de la fila (el estado nunca se comunica solo con color: el componente añade texto). */
export function rowStatus(m, { inReview = false } = {}) {
  if (m.status === 'review' || inReview) return 'dudoso';
  if (m.kind === 'expense' && m.category_id == null && !m.has_splits && m.status !== 'reversed') return 'sin_categoria';
  if (m.status === 'pending') return 'pendiente';
  return 'normal';
}

/**
 * Movimiento de la base -> modelo de fila del componente createMovementRow.
 * ctx: {categories:Map(id->cat), accounts:Map(id->acc), reviewIds?:Set, now}
 */
export function toRow(m, ctx) {
  const cat = m.category_id != null ? ctx.categories.get(m.category_id) : null;
  let category;
  if (m.status === 'reversed') category = { name: 'Eliminado', colorIndex: 8 };
  else if (m.has_splits) category = { name: 'Dividido', colorIndex: 8 };
  else if (m.kind === 'transfer' || m.kind === 'card_payment' || m.kind === 'adjustment') category = { name: KIND_LABEL[m.kind], colorIndex: 8 };
  else if (m.kind === 'income') category = { name: INCOME_TYPE_LABEL[m.income_type] || 'Ingreso', colorIndex: m.income_type === 'unclassified' ? undefined : 2 };
  else if (m.kind === 'refund') category = { name: cat ? `Reembolso · ${cat.name}` : 'Reembolso', colorIndex: cat ? colorIndexOf(cat) : 8 };
  else if (cat) category = { name: cat.name, colorIndex: colorIndexOf(cat) };
  if (m.kind === 'income' && m.income_type === 'unclassified') category = { name: 'Por clasificar', colorIndex: undefined };
  const acc = m.account_id != null ? ctx.accounts.get(m.account_id) : null;
  return {
    id: m.id,
    merchant: merchantLabel(m),
    category,
    account: acc ? acc.name : 'Sin cuenta',
    time: timeLabel(m.occurred_at),
    amountCents: m.amount_cents,
    type: m.direction === 'in' ? 'ingreso' : 'gasto',
    status: rowStatus(m, { inReview: ctx.reviewIds ? ctx.reviewIds.has(m.id) : false }),
  };
}

/** Agrupa filas por día (más recientes primero) con subtotal de gasto neto del día (negativo = salió dinero). */
export function groupByDay(movements, ctx) {
  const groups = [];
  const index = new Map();
  for (const m of movements) {
    const key = dayKey(m.occurred_at);
    let g = index.get(key);
    if (!g) { g = { key, label: dayLabel(m.occurred_at, ctx.now), spendCents: 0, rows: [] }; index.set(key, g); groups.push(g); }
    g.rows.push(toRow(m, ctx));
    if (m.status !== 'reversed' && m.status !== 'review' && !m.is_saving) {
      if (m.kind === 'expense') g.spendCents += m.amount_cents;
      else if (m.kind === 'refund') g.spendCents -= m.amount_cents;
    }
  }
  return groups.map((g) => ({ key: g.key, label: g.label, subtotalCents: g.spendCents !== 0 ? -g.spendCents : undefined, rows: g.rows }));
}

export const REASON_TEXT = {
  low_confidence: 'No estoy seguro de haber leído bien este aviso. Confírmalo o corrígelo.',
  account_unmapped: 'No sé de qué cuenta es. Elige una para seguir.',
  possible_duplicate: 'Se parece a otro movimiento cercano. ¿Es duplicado?',
  no_merchant: 'El aviso no dice dónde fue. Puede ser compra, retiro o traspaso.',
  unclassified_income: 'Entró dinero sin etiqueta. ¿Qué fue?',
  uncategorized: 'Todavía no tiene categoría.',
};
export const reasonText = (code) => REASON_TEXT[code] || 'Conviene revisarlo.';
/** Une varias razones en un solo texto corto, la más importante primero. */
export function reasonsSummary(reasons) {
  const order = ['possible_duplicate', 'unclassified_income', 'account_unmapped', 'no_merchant', 'low_confidence', 'uncategorized'];
  const codes = [...new Set((reasons || []).map(String))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return codes.length ? codes.map(reasonText).join(' ') : reasonText('uncategorized');
}

const ACTOR_LABEL = { user: 'Tú', rule: 'Regla', system: 'Automático' };
/** Línea legible del historial. ctx: {categories:Map, accounts:Map} */
export function describeHistory(h, ctx) {
  const who = ACTOR_LABEL[h.actor] || h.actor;
  const cat = (v) => (v == null ? 'sin categoría' : ctx.categories.get(Number(v))?.name ?? `categoría ${v}`);
  const acc = (v) => (v == null ? 'sin cuenta' : ctx.accounts.get(Number(v))?.name ?? `cuenta ${v}`);
  const txt = (v) => (v == null || v === '' ? 'vacío' : v);
  let what;
  switch (h.field) {
    case 'created': what = `Se creó desde el aviso (${txt(h.new_value)})`; break;
    case 'merged_raw': what = 'Se unió un segundo aviso del mismo cargo'; break;
    case 'splits': what = h.new_value ? 'Se dividió en partes' : 'Se quitó la división'; break;
    case 'category_id': what = `Categoría: ${cat(h.old_value)} → ${cat(h.new_value)}`; break;
    case 'account_id': what = `Cuenta: ${acc(h.old_value)} → ${acc(h.new_value)}`; break;
    case 'merchant_norm': case 'merchant_raw': what = `Comercio: ${txt(h.old_value)} → ${txt(h.new_value)}`; break;
    case 'notes': what = 'Se editaron las notas'; break;
    case 'description': what = 'Se editó la descripción'; break;
    case 'status': what = `Estado: ${STATUS_LABEL[h.old_value] || txt(h.old_value)} → ${STATUS_LABEL[h.new_value] || txt(h.new_value)}`; break;
    case 'kind': what = `Tipo: ${KIND_LABEL[h.old_value] || txt(h.old_value)} → ${KIND_LABEL[h.new_value] || txt(h.new_value)}`; break;
    case 'income_type': what = `Ingreso: ${INCOME_TYPE_LABEL[h.old_value] || txt(h.old_value)} → ${INCOME_TYPE_LABEL[h.new_value] || txt(h.new_value)}`; break;
    case 'is_saving': what = h.new_value === '1' ? 'Marcado como ahorro' : 'Ya no cuenta como ahorro'; break;
    case 'amount_cents': what = `Importe: ${formatMXN(Number(h.old_value))} → ${formatMXN(Number(h.new_value))}`; break;
    case 'occurred_at': what = `Fecha: ${dateTimeLabel(Number(h.old_value))} → ${dateTimeLabel(Number(h.new_value))}`; break;
    case 'transfer_group_id': what = 'Se enlazó como transferencia propia'; break;
    case 'refund_of': what = 'Se enlazó a la compra original'; break;
    default: what = `${h.field}: ${txt(h.old_value)} → ${txt(h.new_value)}`;
  }
  return { when: dateTimeLabel(h.ts), who, what, text: `${dateTimeLabel(h.ts)} · ${who} · ${what}` };
}

/** Frase que explica una regla: "Si el comercio es X, la categoría será Y". */
export function ruleSentence(rule, ctx) {
  const m = rule.match || {};
  const conds = [];
  if (m.merchantEquals) conds.push(`el comercio es ${m.merchantEquals}`);
  if (m.merchantContains) conds.push(`el comercio contiene "${m.merchantContains}"`);
  if (m.merchantRegex) conds.push(`el comercio coincide con ${m.merchantRegex}`);
  if (m.descriptionContains) conds.push(`la descripción contiene "${m.descriptionContains}"`);
  if (m.kind) conds.push(`el aviso es ${m.kind}`);
  if (m.accountLast4) conds.push(`la cuenta termina en ${m.accountLast4}`);
  if (m.bank) conds.push(`el banco es ${m.bank}`);
  if (m.amountEquals != null) conds.push(`el importe es ${formatMXN(m.amountEquals)}`);
  if (m.amountMin != null) conds.push(`el importe es de ${formatMXN(m.amountMin)} o más`);
  if (m.amountMax != null) conds.push(`el importe es de ${formatMXN(m.amountMax)} o menos`);
  const a = rule.action || {};
  const acts = [];
  if (a.setCategoryId != null) acts.push(`la categoría será ${ctx.categories.get(a.setCategoryId)?.name ?? `#${a.setCategoryId}`}`);
  if (a.setMerchantNorm) acts.push(`el comercio se llamará ${a.setMerchantNorm}`);
  if (a.setKind) acts.push(`se tratará como ${KIND_LABEL[a.setKind] || a.setKind}`);
  if (a.setIncomeType) acts.push(`el ingreso será ${INCOME_TYPE_LABEL[a.setIncomeType] || a.setIncomeType}`);
  if (a.setIsSaving) acts.push('contará como ahorro');
  if (a.setAccountId != null) acts.push(`irá a ${ctx.accounts.get(a.setAccountId)?.name ?? `cuenta #${a.setAccountId}`}`);
  if (a.ignore) acts.push('se ignorará');
  if (a.addTags?.length) acts.push(`se etiquetará ${a.addTags.join(', ')}`);
  return `Si ${conds.join(' y ') || 'se cumple la condición'}, ${acts.join(' y ') || 'no cambia nada'}.`;
}
export const RULE_SOURCE_LABEL = { user: 'Tuya', learned: 'Aprendida', seed: 'De inicio' };

/** Semáforo de captura a partir de listenerStatus(). */
export function captureState(status, now) {
  if (!status) return { level: 'unknown', title: 'Sin información', detail: 'No pude consultar el estado de la captura.' };
  if (!status.enabledInSettings) return { level: 'off', title: 'Captura apagada', detail: 'La app no tiene acceso a notificaciones. Sin él no puede leer los avisos del banco.' };
  if (status.connectedNow === false) return { level: 'warn', title: 'Captura desconectada', detail: 'El permiso está activo, pero el servicio no está conectado. En HyperOS suele pasar por ahorro de batería: revisa los pasos de abajo.' };
  const age = status.lastPostedAt ? now - status.lastPostedAt : null;
  if (age != null && age > 7 * DAY_MS) return { level: 'warn', title: 'Conectada, sin avisos recientes', detail: 'Hace más de 7 días que no llega un aviso. Si hiciste compras, algo no está capturando.' };
  return { level: 'ok', title: 'Captura activa', detail: 'La app está leyendo los avisos del banco.' };
}
export function ago(ts, now) {
  if (!ts) return 'nunca';
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return 'hace unos segundos';
  const m = Math.round(s / 60); if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60); if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}
