# Contrato: esquema SQLite (v1)

Solo el líder edita este archivo. Dueño de la implementación (migraciones + repos): **Agente Datos**. Sintaxis limitada al SQLite de Android 11 (3.28): sin `RETURNING`, sin `STRICT`, sin funciones nuevas. Dinero: `INTEGER` en centavos. Tiempos: `INTEGER` epoch milisegundos UTC. Booleanos: `INTEGER` 0/1. IDs: `INTEGER PRIMARY KEY AUTOINCREMENT`. Zona de negocio: `America/Mexico_City` (los meses se calculan en zona local en JS, nunca en SQL).

## Tablas propiedad de Java (se crean con `CREATE TABLE IF NOT EXISTS` al abrir la DB; JS no las altera)

```sql
meta(key TEXT PRIMARY KEY, value TEXT);          -- p. ej. 'schema_floor'
raw_notifications(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  package TEXT NOT NULL,
  sbn_key TEXT NOT NULL,
  post_time INTEGER NOT NULL,                    -- sbn.getPostTime()
  received_at INTEGER NOT NULL,
  title TEXT, text TEXT, big_text TEXT, sub_text TEXT,  -- recortados a 4096 chars
  content_hash TEXT NOT NULL,                    -- sha256(title|text|big_text) hex
  redacted INTEGER NOT NULL DEFAULT 0,           -- contenido oculto por el sistema
  processed_at INTEGER,                          -- lo escribe JS
  process_status TEXT,                           -- 'parsed'|'failed'|'ignored'|NULL (lo escribe JS)
  UNIQUE(package, sbn_key, post_time, content_hash)
);
listener_events(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL,
  kind TEXT NOT NULL,                            -- 'connected'|'disconnected'|'rebind'|'filtered_otp'|'dropped_ratelimit'
  detail TEXT);
```
Trigger: `raw_notifications` es append-only salvo las columnas `processed_at` y `process_status` (BEFORE UPDATE/DELETE aborta si cambia otra cosa; retención borra solo filas procesadas con más de N días vía función Java dedicada).

## Tablas propiedad de JS (migraciones numeradas en `app/js/db/migrations/`)

`schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)`

```sql
accounts(
  id, name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('cash','debit','checking','savings','credit','investment','other')),
  bank TEXT, last4 TEXT,                          -- last4: últimos 4 dígitos de cuenta/tarjeta (varios por cuenta: ver account_aliases)
  currency TEXT NOT NULL DEFAULT 'MXN',
  opening_balance_cents INTEGER NOT NULL DEFAULT 0,   -- activo positivo; en crédito, deuda = negativo
  opening_date INTEGER NOT NULL,
  credit_limit_cents INTEGER, statement_day INTEGER, payment_due_day INTEGER,  -- solo crédito
  manual_balance INTEGER NOT NULL DEFAULT 0,      -- 1 = saldo conciliado a mano (p. ej. cuenta de interés)
  archived INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
account_aliases(id, account_id REFERENCES accounts, bank TEXT, last4 TEXT NOT NULL, label TEXT);  -- '1428' y '51428'→'1428' apuntan a la misma cuenta
categories(id, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('expense','income')),
  parent_id INTEGER, icon TEXT, color_token TEXT, system INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0);
movements(
  id,
  kind TEXT NOT NULL CHECK(kind IN ('expense','income','transfer','card_payment','refund','adjustment')),
  status TEXT NOT NULL CHECK(status IN ('confirmed','pending','review','reversed')),
  account_id INTEGER REFERENCES accounts,          -- NULL = cuenta aún no identificada
  direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),   -- siempre positivo; el signo es direction
  original_currency TEXT, original_amount_cents INTEGER,   -- si el cargo fue en otra moneda
  category_id INTEGER REFERENCES categories,
  merchant_raw TEXT, merchant_norm TEXT, description TEXT, notes TEXT,
  occurred_at INTEGER NOT NULL, captured_at INTEGER NOT NULL,
  date_confidence TEXT NOT NULL DEFAULT 'high' CHECK(date_confidence IN ('high','medium','low')),
  source TEXT NOT NULL CHECK(source IN ('notification','manual','import','system')),
  raw_id INTEGER UNIQUE REFERENCES raw_notifications(id) ON DELETE SET NULL,  -- idempotencia; la retención del crudo no borra el movimiento
  parser_id TEXT, parser_version INTEGER, confidence REAL,
  income_type TEXT CHECK(income_type IN ('salary','refund','loan','other','unclassified')),  -- solo kind=income
  is_saving INTEGER NOT NULL DEFAULT 0,           -- transferencia marcada como ahorro
  transfer_group_id TEXT, refund_of INTEGER REFERENCES movements(id),
  installment_plan_id INTEGER, recurring_id INTEGER,
  has_splits INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
-- índices: (occurred_at), (account_id, occurred_at), (category_id), (status), (transfer_group_id), (merchant_norm)
movement_splits(id, movement_id REFERENCES movements ON DELETE CASCADE, category_id, amount_cents INTEGER NOT NULL CHECK(amount_cents>0), note TEXT);  -- Σ partes = movimiento
movement_sources(movement_id, raw_id, PRIMARY KEY(movement_id, raw_id));                     -- avisos fusionados en un movimiento
movement_history(id, movement_id, ts INTEGER NOT NULL, field TEXT NOT NULL, old_value TEXT, new_value TEXT, actor TEXT NOT NULL CHECK(actor IN ('user','rule','system')));
tags(id, name TEXT UNIQUE NOT NULL); movement_tags(movement_id, tag_id, PRIMARY KEY(movement_id, tag_id));
rules(id, priority INTEGER NOT NULL DEFAULT 100, enabled INTEGER NOT NULL DEFAULT 1,
  match_json TEXT NOT NULL, action_json TEXT NOT NULL,       -- ver parser.md §Reglas
  source TEXT NOT NULL CHECK(source IN ('user','learned','seed')), hits INTEGER NOT NULL DEFAULT 0, last_hit_at INTEGER, created_at INTEGER NOT NULL);
review_items(id, movement_id REFERENCES movements, reasons_json TEXT NOT NULL, opened_at INTEGER NOT NULL, resolved_at INTEGER, resolution TEXT);
settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);         -- monthly_cap_cents, savings_goal_cents, expected_income_cents, lock_enabled, reduce_motion, ...
```

## F4 (migraciones posteriores, mismo dueño)
`budgets(category_id, month_cap_cents…)`, `recurring(…)`, `installment_plans(id, account_id, merchant, total_cents, months, start_date, mode CHECK('total_now','monthly'), …)`, `goals`, `debts`, `account_balance_adjustments` (ajustes de conciliación son movimientos `kind='adjustment'`).

## Semántica contable (obligatoria)
- Saldo de cuenta = `opening_balance_cents` + Σ(`in`) − Σ(`out`) de movimientos con `status IN ('confirmed','pending')` y `occurred_at >= opening_date`. En crédito el saldo es ≤ 0 (deuda). `reversed` no cuenta.
- **Gasto real del mes** = movimientos `kind='expense'` (+ `refund` restando) cuyo estado sea confirmed/pending, excluyendo `transfer`, `card_payment`, `adjustment` e `is_saving=1`.
- `transfer`: dos filas (out/in) con el mismo `transfer_group_id`; no son ingreso ni gasto. `card_payment`: igual que transfer hacia una cuenta `credit`; reduce deuda; no es gasto. Intereses/comisiones de tarjeta = `expense` con categoría sistema.
- Ingreso del mes = movimientos `income` con `income_type` ∈ (`salary`,`other`). `refund` resta del gasto (no es ingreso). `loan` y `unclassified` no cuentan como ingreso (ni como ahorro).
- Un abono sin etiquetar se guarda `kind='income', income_type='unclassified', status='review'`.

## Adenda (líder, 2026-11-27) tras la entrega de Datos
- **Reembolsos, forma canónica:** `kind='refund'` (resta del gasto de su categoría). `income_type='refund'` queda **obsoleto**: cuando el usuario etiqueta un abono como "reembolso", la UI/ledger cambia el movimiento a `kind='refund'` con `income_type=NULL` (y puede enlazar `refund_of`).
- **Splits:** si `has_splits=1`, el gasto por categoría se calcula con `movement_splits`, ignorando `movements.category_id` del padre (debe quedar NULL o ser ignorado). Toda consulta por categoría debe respetar esto para no contar doble.
- **Claves foráneas:** `PRAGMA foreign_keys=ON` lo activa el helper Java (en `onConfigure`); los repos igualmente borran partes explícitamente.
- **Retención de crudos:** Java ejecuta su propio `DELETE` interno (no pasa por el puente); el trigger solo aborta el `DELETE` de filas con `processed_at IS NULL`, y el `UPDATE` solo permite cambiar `processed_at`/`process_status`.
- **Códigos de error del puente:** `bad_sql` = SELECT en `exec`/`transaction` o no-SELECT en `query`; `forbidden` = lista de rechazo (incluye `BEGIN/COMMIT/ROLLBACK` sueltos). Java debe coincidir con el adaptador de prueba.
- **`merchant_norm`** lo calcula el parser (`app/js/parsers/normalizer.js`), no el repo.
- **Tablas F4** (`budgets`, `recurring`, `installment_plans`, `goals`, `debts`) se definen en una migración 0002 en la siguiente fase; hasta entonces `movements.installment_plan_id`/`recurring_id` no tienen FK.

## F4 definitivo (líder, 2026-11-27) — migración 0002 (dueño: Agente Datos)
```sql
ALTER TABLE movements ADD COLUMN notice_kind TEXT;   -- CARGO_TARJETA|CARGO_CUENTA|ABONO|... del parser (el procesador lo llena)
budgets(id, category_id INTEGER NOT NULL UNIQUE REFERENCES categories, cap_cents INTEGER NOT NULL CHECK(cap_cents>0), active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
recurring(id, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('subscription','bill','income','other')),
  amount_cents INTEGER NOT NULL CHECK(amount_cents>0), amount_kind TEXT NOT NULL DEFAULT 'fixed' CHECK(amount_kind IN ('fixed','estimated')),
  frequency TEXT NOT NULL CHECK(frequency IN ('weekly','biweekly','monthly','bimonthly','yearly')),
  anchor_date INTEGER NOT NULL, next_due INTEGER NOT NULL, account_id INTEGER REFERENCES accounts, category_id INTEGER REFERENCES categories,
  merchant_norm TEXT, active INTEGER NOT NULL DEFAULT 1, source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN ('manual','detected')), created_at INTEGER NOT NULL);
installment_plans(id, account_id INTEGER NOT NULL REFERENCES accounts, merchant TEXT, total_cents INTEGER NOT NULL CHECK(total_cents>0),
  months INTEGER NOT NULL CHECK(months>=2), start_date INTEGER NOT NULL, mode TEXT NOT NULL DEFAULT 'total_now' CHECK(mode IN ('total_now','monthly')),
  movement_id INTEGER UNIQUE REFERENCES movements(id), created_at INTEGER NOT NULL);
goals(id, name TEXT NOT NULL, target_cents INTEGER NOT NULL CHECK(target_cents>0), saved_cents INTEGER NOT NULL DEFAULT 0, target_date INTEGER,
  account_id INTEGER REFERENCES accounts, archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
goal_contributions(id, goal_id INTEGER NOT NULL REFERENCES goals ON DELETE CASCADE, amount_cents INTEGER NOT NULL, ts INTEGER NOT NULL, movement_id INTEGER REFERENCES movements(id));
debts(id, name TEXT NOT NULL, balance_cents INTEGER NOT NULL CHECK(balance_cents>=0), apr_bps INTEGER NOT NULL DEFAULT 0, min_payment_cents INTEGER NOT NULL DEFAULT 0,
  due_day INTEGER, account_id INTEGER REFERENCES accounts, archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
```
**Forma de `commitments`** (la construye `app/js/db/repo/commitments.js` a partir de recurring + installment_plans + cuentas de crédito, y la consume `ledger/summary.js`/`forecast.js`): `{kind:'recurring'|'installment'|'card_payment', dueAt:epochMs, amount_cents, countsAgainstBudget:boolean, label, sourceId}`. Pagos de tarjeta: `countsAgainstBudget:false`.
