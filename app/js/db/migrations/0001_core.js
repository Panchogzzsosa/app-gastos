// Núcleo del esquema (docs/contracts/schema.md). Las tablas de F4 (budgets, recurring, installment_plans,
// goals, debts) quedan para 0002+: el contrato aún no define sus columnas.
export const name = 'core';

const TABLES = [
  `CREATE TABLE accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('cash','debit','checking','savings','credit','investment','other')),
    bank TEXT, last4 TEXT,
    currency TEXT NOT NULL DEFAULT 'MXN',
    opening_balance_cents INTEGER NOT NULL DEFAULT 0,
    opening_date INTEGER NOT NULL,
    credit_limit_cents INTEGER, statement_day INTEGER, payment_due_day INTEGER,
    manual_balance INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL)`,
  `CREATE TABLE account_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    bank TEXT, last4 TEXT NOT NULL, label TEXT)`,
  `CREATE TABLE categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('expense','income')),
    parent_id INTEGER REFERENCES categories(id),
    icon TEXT, color_token TEXT,
    system INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind IN ('expense','income','transfer','card_payment','refund','adjustment')),
    status TEXT NOT NULL CHECK(status IN ('confirmed','pending','review','reversed')),
    account_id INTEGER REFERENCES accounts(id),
    direction TEXT NOT NULL CHECK(direction IN ('in','out')),
    amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
    original_currency TEXT, original_amount_cents INTEGER,
    category_id INTEGER REFERENCES categories(id),
    merchant_raw TEXT, merchant_norm TEXT, description TEXT, notes TEXT,
    occurred_at INTEGER NOT NULL,
    captured_at INTEGER NOT NULL,
    date_confidence TEXT NOT NULL DEFAULT 'high' CHECK(date_confidence IN ('high','medium','low')),
    source TEXT NOT NULL CHECK(source IN ('notification','manual','import','system')),
    raw_id INTEGER UNIQUE REFERENCES raw_notifications(id) ON DELETE SET NULL,
    parser_id TEXT, parser_version INTEGER, confidence REAL,
    income_type TEXT CHECK(income_type IN ('salary','refund','loan','other','unclassified')),
    is_saving INTEGER NOT NULL DEFAULT 0,
    transfer_group_id TEXT,
    refund_of INTEGER REFERENCES movements(id),
    installment_plan_id INTEGER, recurring_id INTEGER,
    has_splits INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL)`,
  `CREATE TABLE movement_splits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    movement_id INTEGER NOT NULL REFERENCES movements(id) ON DELETE CASCADE,
    category_id INTEGER REFERENCES categories(id),
    amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
    note TEXT)`,
  `CREATE TABLE movement_sources (
    movement_id INTEGER NOT NULL REFERENCES movements(id),
    raw_id INTEGER NOT NULL,
    PRIMARY KEY (movement_id, raw_id))`,
  `CREATE TABLE movement_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    movement_id INTEGER NOT NULL REFERENCES movements(id),
    ts INTEGER NOT NULL,
    field TEXT NOT NULL, old_value TEXT, new_value TEXT,
    actor TEXT NOT NULL CHECK(actor IN ('user','rule','system')))`,
  `CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL)`,
  `CREATE TABLE movement_tags (
    movement_id INTEGER NOT NULL REFERENCES movements(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id),
    PRIMARY KEY (movement_id, tag_id))`,
  `CREATE TABLE rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    priority INTEGER NOT NULL DEFAULT 100,
    enabled INTEGER NOT NULL DEFAULT 1,
    match_json TEXT NOT NULL, action_json TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('user','learned','seed')),
    hits INTEGER NOT NULL DEFAULT 0, last_hit_at INTEGER,
    created_at INTEGER NOT NULL)`,
  `CREATE TABLE review_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    movement_id INTEGER NOT NULL REFERENCES movements(id),
    reasons_json TEXT NOT NULL,
    opened_at INTEGER NOT NULL,
    resolved_at INTEGER, resolution TEXT)`,
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
];

const INDEXES = [
  'CREATE INDEX idx_movements_occurred ON movements(occurred_at)',
  'CREATE INDEX idx_movements_account ON movements(account_id, occurred_at)',
  'CREATE INDEX idx_movements_category ON movements(category_id)',
  'CREATE INDEX idx_movements_status ON movements(status)',
  'CREATE INDEX idx_movements_transfer ON movements(transfer_group_id)',
  'CREATE INDEX idx_movements_merchant ON movements(merchant_norm)',
  'CREATE INDEX idx_splits_movement ON movement_splits(movement_id)',
  'CREATE INDEX idx_history_movement ON movement_history(movement_id, ts)',
  'CREATE INDEX idx_review_movement ON review_items(movement_id)',
  'CREATE INDEX idx_aliases_last4 ON account_aliases(last4)',
  'CREATE INDEX idx_accounts_last4 ON accounts(last4)',
];

// [nombre, tipo, icono, color_token, system]
const EXPENSE_CATEGORIES = [
  ['Comida', 'utensils', 'cat-1', 0],
  ['Restaurantes', 'restaurant', 'cat-2', 0],
  ['Súper', 'cart', 'cat-3', 0],
  ['Transporte', 'bus', 'cat-4', 0],
  ['Gasolina', 'fuel', 'cat-5', 0],
  ['Ropa', 'shirt', 'cat-6', 0],
  ['Suscripciones', 'repeat', 'cat-7', 0],
  ['Servicios', 'bolt', 'cat-8', 0],
  ['Salud', 'heart', 'cat-9', 0],
  ['Ocio', 'ticket', 'cat-10', 0],
  ['Educación', 'book', 'cat-11', 0],
  ['Hogar/Renta', 'home', 'cat-12', 0],
  ['Intereses y comisiones', 'percent', 'cat-13', 1],
  ['Ahorro', 'piggy', 'cat-14', 1],
];
const INCOME_CATEGORIES = [
  ['Sueldo', 'wallet', 'cat-15', 0],
  ['Reembolso', 'undo', 'cat-16', 0],
  ['Otros', 'plus', 'cat-17', 0],
];

const DEFAULT_SETTINGS = {
  monthly_cap_cents: 2000000,
  savings_goal_cents: 1000000,
  expected_income_cents: 3000000,
};

export function up() {
  const stmts = [...TABLES, ...INDEXES];
  const seed = (rows, kind, offset) =>
    rows.forEach(([n, icon, color, system], i) =>
      stmts.push({
        sql: 'INSERT INTO categories (name, kind, icon, color_token, system, sort) VALUES (?, ?, ?, ?, ?, ?)',
        params: [n, kind, icon, color, system, offset + i],
      }),
    );
  seed(EXPENSE_CATEGORIES, 'expense', 0);
  seed(INCOME_CATEGORIES, 'income', 100);
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    stmts.push({ sql: 'INSERT INTO settings (key, value) VALUES (?, ?)', params: [k, String(v)] });
  }
  const now = Date.now();
  stmts.push({
    sql: "INSERT INTO accounts (name, kind, opening_balance_cents, opening_date, created_at) VALUES ('Efectivo', 'cash', 0, 0, ?)",
    params: [now],
  });
  return stmts;
}
