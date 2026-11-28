import { migrations as defaultMigrations } from './migrations/index.js';

export class MigrationError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'MigrationError';
    this.code = code; // db_newer_than_app | bad_migration_list
  }
}

const normalize = (s) => (typeof s === 'string' ? { sql: s, params: [] } : { sql: s.sql, params: s.params || [] });

/**
 * Aplica migraciones pendientes. Cada `up(db)` devuelve las sentencias a ejecutar (strings o {sql, params});
 * migrate las corre junto con el registro en schema_migrations en UNA transacción, porque el puente
 * solo ofrece transacciones como lista de sentencias.
 */
export async function migrate(db, { migrations = defaultMigrations, now = Date.now } = {}) {
  for (let i = 1; i < migrations.length; i++) {
    if (!(migrations[i].version > migrations[i - 1].version)) {
      throw new MigrationError('bad_migration_list', 'La lista de migraciones debe estar en orden estricto');
    }
  }
  await db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)',
  );
  const rows = await db.query('SELECT version FROM schema_migrations ORDER BY version');
  const applied = new Set(rows.map((r) => r.version));
  const known = migrations.length ? migrations[migrations.length - 1].version : 0;
  const dbVersion = rows.length ? rows[rows.length - 1].version : 0;
  if (dbVersion > known) {
    throw new MigrationError(
      'db_newer_than_app',
      `La base de datos está en la versión ${dbVersion} y esta app solo conoce hasta la ${known}. Actualiza la app.`,
    );
  }
  const pending = migrations.filter((m) => !applied.has(m.version));
  if (!pending.length) return { applied: [], version: dbVersion };

  if (dbVersion > 0) await db.backup?.();

  for (const m of pending) {
    const stmts = ((await m.up(db)) || []).map(normalize);
    stmts.push({
      sql: 'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
      params: [m.version, m.name, now()],
    });
    await db.transaction(stmts);
  }
  return { applied: pending.map((m) => m.version), version: known };
}
