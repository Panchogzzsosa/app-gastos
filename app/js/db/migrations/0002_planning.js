// F4 (docs/contracts/schema.md, "F4 definitivo"): presupuestos, recurrentes, MSI, metas, deudas.
export const name = 'planning';

export function up() {
  return [
    'ALTER TABLE movements ADD COLUMN notice_kind TEXT',
    `CREATE TABLE budgets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id INTEGER NOT NULL UNIQUE REFERENCES categories(id),
      cap_cents INTEGER NOT NULL CHECK(cap_cents > 0),
      active INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL)`,
    `CREATE TABLE recurring (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('subscription','bill','income','other')),
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      amount_kind TEXT NOT NULL DEFAULT 'fixed' CHECK(amount_kind IN ('fixed','estimated')),
      frequency TEXT NOT NULL CHECK(frequency IN ('weekly','biweekly','monthly','bimonthly','yearly')),
      anchor_date INTEGER NOT NULL,
      next_due INTEGER NOT NULL,
      account_id INTEGER REFERENCES accounts(id),
      category_id INTEGER REFERENCES categories(id),
      merchant_norm TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','detected')),
      created_at INTEGER NOT NULL)`,
    `CREATE TABLE installment_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      merchant TEXT,
      total_cents INTEGER NOT NULL CHECK(total_cents > 0),
      months INTEGER NOT NULL CHECK(months >= 2),
      start_date INTEGER NOT NULL,
      mode TEXT NOT NULL DEFAULT 'total_now' CHECK(mode IN ('total_now','monthly')),
      movement_id INTEGER UNIQUE REFERENCES movements(id),
      created_at INTEGER NOT NULL)`,
    `CREATE TABLE goals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      target_cents INTEGER NOT NULL CHECK(target_cents > 0),
      saved_cents INTEGER NOT NULL DEFAULT 0,
      target_date INTEGER,
      account_id INTEGER REFERENCES accounts(id),
      archived INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL)`,
    `CREATE TABLE goal_contributions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
      amount_cents INTEGER NOT NULL,
      ts INTEGER NOT NULL,
      movement_id INTEGER REFERENCES movements(id))`,
    `CREATE TABLE debts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      balance_cents INTEGER NOT NULL CHECK(balance_cents >= 0),
      apr_bps INTEGER NOT NULL DEFAULT 0,
      min_payment_cents INTEGER NOT NULL DEFAULT 0,
      due_day INTEGER,
      account_id INTEGER REFERENCES accounts(id),
      archived INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL)`,
    'CREATE INDEX idx_recurring_due ON recurring(active, next_due)',
    'CREATE INDEX idx_plans_account ON installment_plans(account_id)',
    'CREATE INDEX idx_contrib_goal ON goal_contributions(goal_id, ts)',
    'CREATE INDEX idx_movements_plan ON movements(installment_plan_id)',
    'CREATE INDEX idx_movements_recurring ON movements(recurring_id)',
  ];
}
