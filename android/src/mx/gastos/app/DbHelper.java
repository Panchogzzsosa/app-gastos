package mx.gastos.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

/**
 * Helper singleton de gastos.db. Java posee solo meta, raw_notifications y listener_events;
 * el resto del esquema lo crean las migraciones de JS. No usa PRAGMA user_version para
 * migraciones propias (version fija = 1).
 */
public final class DbHelper extends SQLiteOpenHelper {
    public static final String DB_NAME = "gastos.db";
    private static final int DB_VERSION = 1;
    public static final int DEFAULT_RETENTION_DAYS = 90;
    private static final long EVENTS_RETENTION_DAYS = 180;

    private static volatile DbHelper instance;

    public static DbHelper getInstance(Context context) {
        DbHelper local = instance;
        if (local == null) {
            synchronized (DbHelper.class) {
                local = instance;
                if (local == null) {
                    local = new DbHelper(context.getApplicationContext());
                    instance = local;
                }
            }
        }
        return local;
    }

    private final Context appContext;

    private DbHelper(Context context) {
        super(context, DB_NAME, null, DB_VERSION);
        this.appContext = context;
        setWriteAheadLoggingEnabled(true);
    }

    @Override
    public void onConfigure(SQLiteDatabase db) {
        super.onConfigure(db);
        try {
            db.enableWriteAheadLogging();
        } catch (Throwable ignored) {
            // Continua en modo rollback si el sistema no permite WAL.
        }
        db.setForeignKeyConstraintsEnabled(true);
        // busy_timeout devuelve una fila: se ejecuta con rawQuery, no con execSQL.
        try (Cursor c = db.rawQuery("PRAGMA busy_timeout=5000", null)) {
            c.moveToFirst();
        } catch (Throwable ignored) {
            // El valor por defecto de Android (2500 ms) sigue activo.
        }
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        ensureSchema(db);
    }

    @Override
    public void onOpen(SQLiteDatabase db) {
        super.onOpen(db);
        if (!db.isReadOnly()) ensureSchema(db);
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        ensureSchema(db);
    }

    @Override
    public void onDowngrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        // Nunca fallar al abrir: el esquema real lo gobierna schema_migrations (JS).
    }

    private static void ensureSchema(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT)");
        db.execSQL("CREATE TABLE IF NOT EXISTS raw_notifications("
                + "id INTEGER PRIMARY KEY AUTOINCREMENT,"
                + "package TEXT NOT NULL,"
                + "sbn_key TEXT NOT NULL,"
                + "post_time INTEGER NOT NULL,"
                + "received_at INTEGER NOT NULL,"
                + "title TEXT, text TEXT, big_text TEXT, sub_text TEXT,"
                + "content_hash TEXT NOT NULL,"
                + "redacted INTEGER NOT NULL DEFAULT 0,"
                + "processed_at INTEGER,"
                + "process_status TEXT,"
                + "UNIQUE(package, sbn_key, post_time, content_hash))");
        db.execSQL("CREATE TABLE IF NOT EXISTS listener_events("
                + "id INTEGER PRIMARY KEY AUTOINCREMENT,"
                + "ts INTEGER NOT NULL,"
                + "kind TEXT NOT NULL,"
                + "detail TEXT)");
        // Append-only: solo processed_at y process_status pueden cambiar.
        db.execSQL("CREATE TRIGGER IF NOT EXISTS raw_notifications_no_update "
                + "BEFORE UPDATE ON raw_notifications "
                + "WHEN NEW.id IS NOT OLD.id OR NEW.package IS NOT OLD.package "
                + "OR NEW.sbn_key IS NOT OLD.sbn_key OR NEW.post_time IS NOT OLD.post_time "
                + "OR NEW.received_at IS NOT OLD.received_at OR NEW.title IS NOT OLD.title "
                + "OR NEW.text IS NOT OLD.text OR NEW.big_text IS NOT OLD.big_text "
                + "OR NEW.sub_text IS NOT OLD.sub_text OR NEW.content_hash IS NOT OLD.content_hash "
                + "OR NEW.redacted IS NOT OLD.redacted "
                + "BEGIN SELECT RAISE(ABORT, 'raw_notifications is append-only'); END");
        // Solo se borran filas ya procesadas (retencion).
        db.execSQL("CREATE TRIGGER IF NOT EXISTS raw_notifications_no_delete "
                + "BEFORE DELETE ON raw_notifications WHEN OLD.processed_at IS NULL "
                + "BEGIN SELECT RAISE(ABORT, 'raw_notifications unprocessed rows cannot be deleted'); END");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_raw_processed ON raw_notifications(processed_at)");
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_listener_events_ts ON listener_events(ts)");
    }

    // ---- API usada por el servicio y el puente ----

    /** Inserta un aviso crudo. Devuelve el id, o -1 si ya existia (UNIQUE) o fallo. */
    public long insertRaw(ContentValues values) {
        try {
            return getWritableDatabase().insertWithOnConflict(
                    "raw_notifications", null, values, SQLiteDatabase.CONFLICT_IGNORE);
        } catch (Throwable t) {
            return -1;
        }
    }

    public void logEvent(String kind, String detail) {
        try {
            ContentValues cv = new ContentValues();
            cv.put("ts", System.currentTimeMillis());
            cv.put("kind", kind);
            if (detail == null) cv.putNull("detail");
            else cv.put("detail", detail.length() > 500 ? detail.substring(0, 500) : detail);
            getWritableDatabase().insert("listener_events", null, cv);
        } catch (Throwable ignored) {
            // El registro de eventos nunca debe romper la captura.
        }
    }

    public String getMeta(String key) {
        try (Cursor c = getWritableDatabase().rawQuery("SELECT value FROM meta WHERE key=?", new String[] {key})) {
            return c.moveToFirst() && !c.isNull(0) ? c.getString(0) : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /** Dias de retencion configurables en meta 'retention_days'. */
    public static int retentionDays() {
        DbHelper h = instance;
        if (h == null) return DEFAULT_RETENTION_DAYS;
        try {
            String v = h.getMeta("retention_days");
            if (v != null) {
                int n = Integer.parseInt(v.trim());
                if (n >= 7 && n <= 3650) return n;
            }
        } catch (Throwable ignored) {
            // Valor por defecto.
        }
        return DEFAULT_RETENTION_DAYS;
    }

    /** Ultimo ts de un tipo de evento, o 0. */
    public long lastEventTs(String kind) {
        try (Cursor c = getWritableDatabase().rawQuery(
                "SELECT MAX(ts) FROM listener_events WHERE kind=?", new String[] {kind})) {
            return c.moveToFirst() && !c.isNull(0) ? c.getLong(0) : 0L;
        } catch (Throwable t) {
            return 0L;
        }
    }

    public long lastPostedAt() {
        try (Cursor c = getWritableDatabase().rawQuery("SELECT MAX(received_at) FROM raw_notifications", null)) {
            return c.moveToFirst() && !c.isNull(0) ? c.getLong(0) : 0L;
        } catch (Throwable t) {
            return 0L;
        }
    }

    /**
     * Retencion: borra SOLO filas de raw_notifications ya procesadas con mas de {@code days} dias
     * (y no referenciadas por movements.raw_id si esa tabla existe), y eventos viejos del listener.
     * Devuelve las filas crudas borradas.
     */
    public int purgeProcessed(int days) {
        try {
            SQLiteDatabase db = getWritableDatabase();
            long cutoff = System.currentTimeMillis() - days * 86_400_000L;
            String where = "processed_at IS NOT NULL AND processed_at < ?";
            boolean hasMovements = false;
            try (Cursor c = db.rawQuery("SELECT 1 FROM sqlite_master WHERE type='table' AND name='movements'", null)) {
                hasMovements = c.moveToFirst();
            }
            if (hasMovements) {
                where += " AND id NOT IN (SELECT raw_id FROM movements WHERE raw_id IS NOT NULL)";
            }
            int deleted = db.delete("raw_notifications", where, new String[] {String.valueOf(cutoff)});
            db.delete("listener_events", "ts < ?",
                    new String[] {String.valueOf(System.currentTimeMillis() - EVENTS_RETENTION_DAYS * 86_400_000L)});
            return deleted;
        } catch (Throwable t) {
            return 0;
        }
    }

    /**
     * Borrado total de lo nativo (solo Java). El trigger de "no borrar sin procesar" se quita y se
     * restituye dentro de la MISMA transaccion: si algo falla, todo vuelve atras y la proteccion sigue.
     */
    public void wipeAll() {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.execSQL("DROP TRIGGER IF EXISTS raw_notifications_no_delete");
            db.execSQL("DELETE FROM raw_notifications");
            db.execSQL("DELETE FROM listener_events");
            ensureSchema(db); // recrea el trigger (IF NOT EXISTS)
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        try {
            db.execSQL("VACUUM"); // libera paginas con datos borrados
        } catch (Throwable ignored) {
            // Mejor-esfuerzo.
        }
        try (Cursor c = db.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
            c.moveToFirst();
        } catch (Throwable ignored) {
            // Mejor-esfuerzo.
        }
    }

    public Context context() {
        return appContext;
    }
}
