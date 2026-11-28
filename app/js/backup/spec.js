// Especificación de las tablas de JS que entran al respaldo (docs/contracts/schema.md, migraciones 0001 y 0002).
// Es la lista blanca de columnas para exportar/importar. Si una migración nueva añade columnas o tablas,
// hay que reflejarlo aquí: tests/backup/spec-drift.test.js lo detecta comparando contra la base real.
//
// Tipos: int (entero seguro), text, real (finito), bool (0/1).
// nn = NOT NULL; def = valor por defecto cuando el archivo es de un esquema anterior y la columna no existía.
const int = (o = {}) => ({ t: 'int', ...o });
const text = (o = {}) => ({ t: 'text', ...o });
const real = (o = {}) => ({ t: 'real', ...o });
const bool = (def = 0) => ({ t: 'bool', nn: true, def });
const pk = () => int({ nn: true });
const fk = (table, o = {}) => int({ fk: table, ...o });

export const TABLES = {
  accounts: {
    since: 1, pk: ['id'], order: 'id',
    cols: {
      id: pk(), name: text({ nn: true }),
      kind: text({ nn: true, enum: ['cash', 'debit', 'checking', 'savings', 'credit', 'investment', 'other'] }),
      bank: text(), last4: text(), currency: text({ nn: true, def: 'MXN' }),
      opening_balance_cents: int({ nn: true, def: 0 }), opening_date: int({ nn: true }),
      credit_limit_cents: int(), statement_day: int(), payment_due_day: int(),
      manual_balance: bool(), archived: bool(), sort: int({ nn: true, def: 0 }), created_at: int({ nn: true }),
    },
  },
  account_aliases: {
    since: 1, pk: ['id'], order: 'id',
    cols: { id: pk(), account_id: fk('accounts', { nn: true }), bank: text(), last4: text({ nn: true }), label: text() },
  },
  categories: {
    since: 1, pk: ['id'], order: 'id', selfRef: 'parent_id',
    cols: {
      id: pk(), name: text({ nn: true }), kind: text({ nn: true, enum: ['expense', 'income'] }),
      parent_id: fk('categories'), icon: text(), color_token: text(),
      system: bool(), archived: bool(), sort: int({ nn: true, def: 0 }),
    },
  },
  movements: {
    since: 1, pk: ['id'], order: 'id', selfRef: 'refund_of',
    unique: ['raw_id'],
    cols: {
      id: pk(),
      kind: text({ nn: true, enum: ['expense', 'income', 'transfer', 'card_payment', 'refund', 'adjustment'] }),
      status: text({ nn: true, enum: ['confirmed', 'pending', 'review', 'reversed'] }),
      account_id: fk('accounts'), direction: text({ nn: true, enum: ['in', 'out'] }),
      amount_cents: int({ nn: true, min: 1 }), original_currency: text(), original_amount_cents: int(),
      category_id: fk('categories'), merchant_raw: text(), merchant_norm: text(), description: text(), notes: text(),
      occurred_at: int({ nn: true }), captured_at: int({ nn: true }),
      date_confidence: text({ nn: true, def: 'high', enum: ['high', 'medium', 'low'] }),
      source: text({ nn: true, enum: ['notification', 'manual', 'import', 'system'] }),
      raw_id: int(), parser_id: text(), parser_version: int(), confidence: real(),
      income_type: text({ enum: ['salary', 'refund', 'loan', 'other', 'unclassified'] }),
      is_saving: bool(), transfer_group_id: text(), refund_of: fk('movements'),
      installment_plan_id: int(), recurring_id: int(), has_splits: bool(),
      created_at: int({ nn: true }), updated_at: int({ nn: true }),
      notice_kind: { ...text(), since: 2 },
    },
  },
  movement_splits: {
    since: 1, pk: ['id'], order: 'id',
    cols: { id: pk(), movement_id: fk('movements', { nn: true }), category_id: fk('categories'), amount_cents: int({ nn: true, min: 1 }), note: text() },
  },
  movement_sources: {
    since: 1, pk: ['movement_id', 'raw_id'], order: 'movement_id, raw_id',
    cols: { movement_id: fk('movements', { nn: true }), raw_id: int({ nn: true }) },
  },
  movement_history: {
    since: 1, pk: ['id'], order: 'id',
    cols: {
      id: pk(), movement_id: fk('movements', { nn: true }), ts: int({ nn: true }), field: text({ nn: true }),
      old_value: text(), new_value: text(), actor: text({ nn: true, enum: ['user', 'rule', 'system'] }),
    },
  },
  tags: { since: 1, pk: ['id'], order: 'id', unique: ['name'], cols: { id: pk(), name: text({ nn: true }) } },
  movement_tags: {
    since: 1, pk: ['movement_id', 'tag_id'], order: 'movement_id, tag_id',
    cols: { movement_id: fk('movements', { nn: true }), tag_id: fk('tags', { nn: true }) },
  },
  rules: {
    since: 1, pk: ['id'], order: 'id',
    cols: {
      id: pk(), priority: int({ nn: true, def: 100 }), enabled: bool(1),
      match_json: text({ nn: true, json: true }), action_json: text({ nn: true, json: true }),
      source: text({ nn: true, enum: ['user', 'learned', 'seed'] }), hits: int({ nn: true, def: 0 }),
      last_hit_at: int(), created_at: int({ nn: true }),
    },
  },
  review_items: {
    since: 1, pk: ['id'], order: 'id',
    cols: {
      id: pk(), movement_id: fk('movements', { nn: true }), reasons_json: text({ nn: true, json: true }),
      opened_at: int({ nn: true }), resolved_at: int(), resolution: text(),
    },
  },
  settings: { since: 1, pk: ['key'], order: 'key', cols: { key: text({ nn: true }), value: text({ nn: true }) } },
  budgets: {
    since: 2, pk: ['id'], order: 'id', unique: ['category_id'],
    cols: { id: pk(), category_id: fk('categories', { nn: true }), cap_cents: int({ nn: true, min: 1 }), active: bool(1), created_at: int({ nn: true }) },
  },
  recurring: {
    since: 2, pk: ['id'], order: 'id',
    cols: {
      id: pk(), name: text({ nn: true }), kind: text({ nn: true, enum: ['subscription', 'bill', 'income', 'other'] }),
      amount_cents: int({ nn: true, min: 1 }), amount_kind: text({ nn: true, def: 'fixed', enum: ['fixed', 'estimated'] }),
      frequency: text({ nn: true, enum: ['weekly', 'biweekly', 'monthly', 'bimonthly', 'yearly'] }),
      anchor_date: int({ nn: true }), next_due: int({ nn: true }), account_id: fk('accounts'), category_id: fk('categories'),
      merchant_norm: text(), active: bool(1), source: text({ nn: true, def: 'manual', enum: ['manual', 'detected'] }),
      created_at: int({ nn: true }),
    },
  },
  installment_plans: {
    since: 2, pk: ['id'], order: 'id', unique: ['movement_id'],
    cols: {
      id: pk(), account_id: fk('accounts', { nn: true }), merchant: text(), total_cents: int({ nn: true, min: 1 }),
      months: int({ nn: true, min: 2 }), start_date: int({ nn: true }),
      mode: text({ nn: true, def: 'total_now', enum: ['total_now', 'monthly'] }), movement_id: fk('movements'), created_at: int({ nn: true }),
    },
  },
  goals: {
    since: 2, pk: ['id'], order: 'id',
    cols: {
      id: pk(), name: text({ nn: true }), target_cents: int({ nn: true, min: 1 }), saved_cents: int({ nn: true, def: 0 }),
      target_date: int(), account_id: fk('accounts'), archived: bool(), created_at: int({ nn: true }),
    },
  },
  goal_contributions: {
    since: 2, pk: ['id'], order: 'id',
    cols: { id: pk(), goal_id: fk('goals', { nn: true }), amount_cents: int({ nn: true }), ts: int({ nn: true }), movement_id: fk('movements') },
  },
  debts: {
    since: 2, pk: ['id'], order: 'id',
    cols: {
      id: pk(), name: text({ nn: true }), balance_cents: int({ nn: true, min: 0 }), apr_bps: int({ nn: true, def: 0 }),
      min_payment_cents: int({ nn: true, def: 0 }), due_day: int(), account_id: fk('accounts'), archived: bool(), created_at: int({ nn: true }),
    },
  },
};

/** Tablas que se escriben al restaurar, padres antes que hijos (orden de INSERT). */
export const INSERT_ORDER = [
  'categories', 'accounts', 'account_aliases', 'tags', 'rules', 'budgets', 'recurring', 'movements',
  'installment_plans', 'movement_splits', 'movement_sources', 'movement_history', 'movement_tags',
  'review_items', 'goals', 'goal_contributions', 'debts', 'settings',
];
/** Orden de DELETE: hijos antes que padres. */
export const DELETE_ORDER = [...INSERT_ORDER].reverse();

/** Solo se exportan como información; el puente impide reescribirlas. */
export const EXPORT_ONLY = ['schema_migrations'];
export const OPTIONAL_RAW = 'raw_notifications';

/** Columnas de `raw_notifications` que se exportan (opcional, casilla "incluir avisos crudos"). */
export const RAW_COLUMNS = {
  id: pk(), package: text({ nn: true }), sbn_key: text({ nn: true }), post_time: int({ nn: true }), received_at: int({ nn: true }),
  title: text(), text: text(), big_text: text(), sub_text: text(), content_hash: text({ nn: true }),
  redacted: bool(), processed_at: int(), process_status: text(),
};

export const SCHEMA_MIGRATIONS_COLS = { version: pk(), name: text({ nn: true }), applied_at: int({ nn: true }) };

/** Columnas de una tabla que existen en un esquema de versión `v`. */
export function columnsFor(table, v) {
  return Object.entries(TABLES[table].cols).filter(([, c]) => (c.since || 1) <= v).map(([k]) => k);
}
