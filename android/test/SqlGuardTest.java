package mx.gastos.app;

/**
 * Runner sin dependencias para SqlGuard (no se empaqueta en el APK).
 * Uso: android/test/run.sh
 */
public final class SqlGuardTest {
    private static int failures = 0;
    private static int total = 0;

    /** expected: "SELECT" | "INSERT" | "OTHER" | "forbidden" | "bad_sql". */
    private static void t(String mode, String expected, String sql) {
        total++;
        String got;
        try {
            got = SqlGuard.check(sql, mode.equals("q") ? SqlGuard.QUERY : SqlGuard.EXEC).name();
        } catch (SqlGuard.GuardException e) {
            got = e.code;
        }
        if (!got.equals(expected)) {
            failures++;
            System.out.println("FALLO [" + mode + "] esperado=" + expected + " obtenido=" + got + " :: " + sql.replace("\n", "\\n"));
        }
    }

    public static void main(String[] args) {
        // ---- consultas ----
        t("q", "SELECT", "SELECT * FROM movements WHERE id=?");
        t("q", "SELECT", "  select 1 ;  ");
        t("q", "SELECT", "SELECT value FROM meta WHERE key=?");
        t("q", "SELECT", "SELECT replace(a,'x','y') FROM t");
        t("q", "SELECT", "SELECT ';' || 'DROP TABLE x' FROM t");
        t("q", "SELECT", "WITH x AS (SELECT 1) SELECT * FROM x");
        t("q", "SELECT", "SELECT 1 /* ; DELETE FROM meta */");
        t("q", "SELECT", "SELECT 1 -- ; DROP TABLE x");
        t("q", "forbidden", "select 1; select 2");
        t("q", "forbidden", "PRAGMA user_version");
        t("q", "forbidden", "SELECT load_extension('x')");
        t("q", "forbidden", "WITH x AS (SELECT 1) DELETE FROM t");
        t("q", "forbidden", "WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x");
        t("q", "forbidden", "SELECT 1\u0000; DROP TABLE x");
        t("q", "bad_sql", "UPDATE t SET a=1");
        t("q", "bad_sql", "");
        t("q", "bad_sql", "SELECT 'abierto");
        // ---- escritura permitida ----
        t("e", "INSERT", "INSERT INTO movements(a) VALUES(?)");
        t("e", "INSERT", "insert or replace into settings(key,value) values(?,?)");
        t("e", "INSERT", "REPLACE INTO settings(key,value) VALUES(?,?)");
        t("e", "OTHER", "UPDATE movements SET a=1 WHERE id=?");
        t("e", "OTHER", "DELETE FROM movements WHERE id=?");
        t("e", "OTHER", "UPDATE raw_notifications SET processed_at=?, process_status=? WHERE id=?");
        t("e", "OTHER", "update  RAW_NOTIFICATIONS\n set processed_at = ? ,\nprocess_status=? where id=? ;");
        t("e", "OTHER", "UPDATE raw_notifications /* x */ SET processed_at=?, process_status=? WHERE id=?");
        t("e", "INSERT", "INSERT INTO movements SELECT * FROM raw_notifications");
        t("e", "OTHER", "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)");
        t("e", "OTHER", "CREATE TABLE budgets (id INTEGER PRIMARY KEY, raw_id INTEGER REFERENCES raw_notifications(id))");
        t("e", "OTHER", "CREATE INDEX idx_a ON movements(occurred_at)");
        t("e", "OTHER", "CREATE UNIQUE INDEX IF NOT EXISTS idx_b ON movements(raw_id)");
        t("e", "OTHER", "ALTER TABLE movements ADD COLUMN notice_kind TEXT");
        t("e", "INSERT", "WITH c AS (SELECT 1 AS x) INSERT INTO t SELECT x FROM c");
        // ---- tablas protegidas ----
        t("e", "forbidden", "UPDATE raw_notifications SET title='x' WHERE id=1");
        t("e", "forbidden", "UPDATE raw_notifications SET processed_at=?, process_status=? WHERE 1=1");
        t("e", "forbidden", "UPDATE raw_notifications SET processed_at=?, process_status=? WHERE id=?; DELETE FROM raw_notifications");
        t("e", "forbidden", "DELETE FROM raw_notifications");
        t("e", "forbidden", "DELETE FROM \"Listener_Events\"");
        t("e", "forbidden", "INSERT INTO main.raw_notifications(package) VALUES('x')");
        t("e", "forbidden", "INSERT INTO listener_events(ts,kind) VALUES(1,'x')");
        t("e", "forbidden", "WITH c AS (SELECT 1) UPDATE raw_notifications SET processed_at=1");
        t("e", "forbidden", "UPDATE meta SET value='x' WHERE key='package_allowlist'");
        t("e", "forbidden", "INSERT OR REPLACE INTO meta(key,value) VALUES('package_allowlist','*')");
        t("e", "forbidden", "DELETE FROM [meta]");
        t("e", "forbidden", "UPDATE `META` SET value=1");
        t("e", "forbidden", "UPDATE sqlite_master SET sql='x'");
        // ---- DDL ----
        t("e", "forbidden", "DROP TRIGGER raw_notifications_no_update");
        t("e", "forbidden", "drop trigger if exists raw_notifications_no_update");
        t("e", "forbidden", "DROP TABLE raw_notifications");
        t("e", "forbidden", "DROP TABLE movements");
        t("e", "forbidden", "DROP INDEX idx_a");
        t("e", "forbidden", "CREATE TRIGGER t1 AFTER INSERT ON movements BEGIN DELETE FROM x; END");
        t("e", "forbidden", "CREATE TEMP TRIGGER x AFTER INSERT ON movements BEGIN SELECT 1; END");
        t("e", "forbidden", "CREATE VIEW v AS SELECT 1");
        t("e", "forbidden", "CREATE TEMP TABLE x(a)");
        t("e", "forbidden", "CREATE TABLE meta(a)");
        t("e", "forbidden", "CREATE TABLE raw_notifications_v2(a)");
        t("e", "forbidden", "CREATE INDEX i ON raw_notifications(title)");
        t("e", "forbidden", "CREATE INDEX i ON listener_events(ts)");
        t("e", "forbidden", "CREATE TABLE temp.x(a)");
        t("e", "forbidden", "ALTER TABLE raw_notifications ADD COLUMN x TEXT");
        t("e", "forbidden", "ALTER TABLE movements RENAME TO m2");
        t("e", "forbidden", "ALTER TABLE movements DROP COLUMN notes");
        t("e", "forbidden", "ALTER TABLE movements RENAME COLUMN a TO b");
        t("e", "forbidden", "ANALYZE");
        t("e", "forbidden", "REINDEX");
        // ---- otros ----
        t("e", "forbidden", "ATTACH DATABASE 'x.db' AS x");
        t("e", "forbidden", "ATTACH/**/DATABASE 'x.db' AS x");
        t("e", "forbidden", "DETACH x");
        t("e", "forbidden", "PRAGMA writable_schema=1");
        t("e", "forbidden", "VACUUM INTO 'x'");
        t("e", "forbidden", "UPDATE movements SET a=1; DELETE FROM x");
        t("e", "forbidden", "UPDATE movements SET a=1 /* ok */ ; /* y */ DELETE FROM x");
        t("e", "forbidden", "BEGIN");
        t("e", "forbidden", "COMMIT");
        t("e", "bad_sql", "SELECT 1");
        t("e", "bad_sql", "EXPLAIN SELECT 1");
        t("e", "bad_sql", "INSERT movements VALUES(1)");
        t("e", "bad_sql", "UPDATE t SET a='abierto");
        t("e", "bad_sql", "   ");
        System.out.println(total + " casos, " + failures + " fallos");
        if (failures > 0) System.exit(1);
    }
}
