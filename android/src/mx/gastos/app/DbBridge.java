package mx.gastos.app;

import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.DatabaseUtils;
import android.database.sqlite.SQLiteCantOpenDatabaseException;
import android.database.sqlite.SQLiteConstraintException;
import android.database.sqlite.SQLiteCursor;
import android.database.sqlite.SQLiteCursorDriver;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteDatabaseCorruptException;
import android.database.sqlite.SQLiteDiskIOException;
import android.database.sqlite.SQLiteFullException;
import android.database.sqlite.SQLiteProgram;
import android.database.sqlite.SQLiteQuery;
import android.database.sqlite.SQLiteStatement;
import android.net.Uri;
import android.provider.Settings;
import android.util.Base64;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Puente JS (window.GastosDB). Ver docs/contracts/bridge.md. Todas las respuestas son JSON. */
public final class DbBridge {
    static final String PREFS = "gastos_prefs";
    static final String PREF_LOCK = "lock_enabled";
    static final int MAX_ROWS = 2000;
    private static final int MAX_STATEMENTS = 1000;
    private static final int KEEP_BACKUPS = 3;
    private static final int MAX_SAVE_BYTES = 64 * 1024 * 1024;

    private final Context ctx;

    public DbBridge(Context context) {
        this.ctx = context.getApplicationContext();
    }

    private SQLiteDatabase db() {
        return DbHelper.getInstance(ctx).getWritableDatabase();
    }

    // =================== API del contrato ===================

    @android.webkit.JavascriptInterface
    public String query(String sql, String paramsJson) {
        try {
            JSONArray params = parseParams(paramsJson);
            guard(sql, SqlGuard.QUERY);
            JSONObject res = runQuery(db(), sql, params);
            res.put("ok", true);
            return res.toString();
        } catch (Throwable t) {
            return fail(t);
        }
    }

    @android.webkit.JavascriptInterface
    public String exec(String sql, String paramsJson) {
        try {
            JSONArray params = parseParams(paramsJson);
            SqlGuard.Kind kind = guard(sql, SqlGuard.EXEC);
            SQLiteDatabase d = db();
            JSONObject res;
            d.beginTransaction();
            try {
                res = runExec(d, sql, params, kind);
                d.setTransactionSuccessful();
            } finally {
                d.endTransaction();
            }
            res.put("ok", true);
            return res.toString();
        } catch (Throwable t) {
            return fail(t);
        }
    }

    @android.webkit.JavascriptInterface
    public String transaction(String stmtsJson) {
        try {
            JSONArray stmts = parseStatements(stmtsJson);
            int n = stmts.length();
            String[] sqls = new String[n];
            JSONArray[] ps = new JSONArray[n];
            SqlGuard.Kind[] kinds = new SqlGuard.Kind[n];
            for (int i = 0; i < n; i++) {
                JSONObject s = stmts.getJSONObject(i);
                sqls[i] = s.getString("sql");
                ps[i] = paramsOf(s);
                kinds[i] = guard(sqls[i], SqlGuard.EXEC);
            }
            JSONArray results = new JSONArray();
            SQLiteDatabase d = db();
            d.beginTransaction();
            try {
                for (int i = 0; i < n; i++) {
                    results.put(runExec(d, sqls[i], ps[i], kinds[i]));
                }
                d.setTransactionSuccessful();
            } finally {
                d.endTransaction();
            }
            return new JSONObject().put("ok", true).put("results", results).toString();
        } catch (Throwable t) {
            return fail(t);
        }
    }

    @android.webkit.JavascriptInterface
    public String queryBatch(String stmtsJson) {
        try {
            JSONArray stmts = parseStatements(stmtsJson);
            int n = stmts.length();
            String[] sqls = new String[n];
            JSONArray[] ps = new JSONArray[n];
            for (int i = 0; i < n; i++) {
                JSONObject s = stmts.getJSONObject(i);
                sqls[i] = s.getString("sql");
                ps[i] = paramsOf(s);
                guard(sqls[i], SqlGuard.QUERY);
            }
            JSONArray results = new JSONArray();
            SQLiteDatabase d = db();
            // Transaccion diferida: en WAL da una lectura consistente entre las consultas.
            d.beginTransactionNonExclusive();
            try {
                for (int i = 0; i < n; i++) {
                    results.put(runQuery(d, sqls[i], ps[i]));
                }
            } finally {
                d.endTransaction();
            }
            return new JSONObject().put("ok", true).put("results", results).toString();
        } catch (Throwable t) {
            return fail(t);
        }
    }

    @android.webkit.JavascriptInterface
    public String backupDb() {
        try {
            File dir = new File(ctx.getFilesDir(), "backups");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new BridgeException("io", "no se pudo crear backups/");
            File out = new File(dir, "gastos-" + System.currentTimeMillis() + ".db");
            SQLiteDatabase d = db();
            try {
                // Copia consistente (SQLite >= 3.27). Uso interno del puente, no expuesto a JS.
                d.execSQL("VACUUM INTO '" + out.getAbsolutePath().replace("'", "''") + "'");
            } catch (Throwable vacuumFailed) {
                if (out.exists()) out.delete();
                try (Cursor c = d.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null)) {
                    c.moveToFirst();
                }
                copyFile(ctx.getDatabasePath(DbHelper.DB_NAME), out);
            }
            rotateBackups(dir, KEEP_BACKUPS);
            return new JSONObject().put("ok", true).put("name", out.getName()).toString();
        } catch (Throwable t) {
            return fail(t);
        }
    }

    @android.webkit.JavascriptInterface
    public String listenerStatus() {
        try {
            DbHelper h = DbHelper.getInstance(ctx);
            boolean enabled = false;
            try {
                NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                enabled = nm != null
                        && nm.isNotificationListenerAccessGranted(new ComponentName(ctx, CaptureService.class));
            } catch (Throwable ignored) {
                enabled = false;
            }
            return new JSONObject()
                    .put("enabledInSettings", enabled)
                    .put("lastConnectedAt", h.lastEventTs("connected"))
                    .put("lastDisconnectedAt", h.lastEventTs("disconnected"))
                    .put("lastPostedAt", h.lastPostedAt())
                    .put("connectedNow", CaptureService.isConnected())
                    .toString();
        } catch (Throwable t) {
            return fail(t);
        }
    }

    @android.webkit.JavascriptInterface
    public String openNotificationAccessSettings() {
        try {
            if (launch(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))) return opened("notification_access");
            if (launch(appDetails())) return opened("app_details");
            throw new BridgeException("io", "no se pudo abrir ajustes");
        } catch (Throwable t) {
            return fail(t);
        }
    }

    @android.webkit.JavascriptInterface
    public String openBatterySettings() {
        try {
            if (launch(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))) return opened("battery");
            if (launch(appDetails())) return opened("app_details");
            throw new BridgeException("io", "no se pudo abrir ajustes");
        } catch (Throwable t) {
            return fail(t);
        }
    }

    @android.webkit.JavascriptInterface
    public String openAutostartSettings() {
        try {
            Intent xiaomi = new Intent().setComponent(new ComponentName(
                    "com.miui.securitycenter", "com.miui.permcenter.autostart.AutostartManagementActivity"));
            if (launch(xiaomi)) return opened("autostart");
            if (launch(appDetails())) return opened("app_details");
            throw new BridgeException("io", "no se pudo abrir ajustes");
        } catch (Throwable t) {
            return fail(t);
        }
    }

    // =================== Anadidos al contrato (documentar) ===================

    @android.webkit.JavascriptInterface
    public String setLockEnabled(boolean enabled) {
        try {
            boolean current = isLockOn(ctx);
            if (enabled && !current) {
                // No dejar al usuario fuera: exige biometria o credencial de pantalla ya configurada.
                int can = MainActivity.canAuthenticate(ctx);
                if (can == android.hardware.biometrics.BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
                        || can == android.hardware.biometrics.BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) {
                    return error("forbidden", "configura primero un bloqueo de pantalla en el telefono");
                }
            }
            if (!enabled && current) {
                // Desactivar el bloqueo exige autenticarse (bloquea este hilo del puente, no el principal).
                String r = MainActivity.confirmUser("Confirma para desactivar el bloqueo");
                if (!r.equals("ok")) return error("forbidden", "autenticacion requerida");
            }
            prefs(ctx).edit().putBoolean(PREF_LOCK, enabled).apply();
            return new JSONObject().put("ok", true).put("enabled", enabled).toString();
        } catch (Throwable t) {
            return fail(t);
        }
    }

    @android.webkit.JavascriptInterface
    public String isLockEnabled() {
        try {
            return new JSONObject().put("ok", true).put("enabled", isLockOn(ctx)).toString();
        } catch (Throwable t) {
            return fail(t);
        }
    }

    /**
     * Guarda un archivo con el selector del sistema (ACTION_CREATE_DOCUMENT). Asincrono:
     * responde {"ok":true,"pending":true,"token":"..."} y luego llama
     * window.__gastosSaveDone(token, {ok:true} | {ok:false,error:"cancelled"|"io"}).
     */
    @android.webkit.JavascriptInterface
    public String saveFile(String fileName, String mimeType, String base64Data) {
        try {
            if (base64Data == null || base64Data.length() > (MAX_SAVE_BYTES / 3) * 4 + 8) {
                throw new BridgeException("bad_sql", "datos invalidos");
            }
            byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
            byte[] rnd = new byte[16];
            new java.security.SecureRandom().nextBytes(rnd);
            StringBuilder tk = new StringBuilder();
            for (byte b : rnd) tk.append(Character.forDigit((b >> 4) & 0xF, 16)).append(Character.forDigit(b & 0xF, 16));
            String token = tk.toString();
            if (!MainActivity.startSave(token, safeName(fileName), safeMime(mimeType), bytes)) {
                throw new BridgeException("io", "no se pudo abrir el selector");
            }
            return new JSONObject().put("ok", true).put("pending", true).put("token", token).toString();
        } catch (Throwable t) {
            return fail(t);
        }
    }

    /**
     * Borra todo lo que solo Java puede borrar: raw_notifications completo, listener_events,
     * files/backups/ y las SharedPreferences. JS debe vaciar antes sus propias tablas (FK movements.raw_id).
     */
    @android.webkit.JavascriptInterface
    public String wipeNativeData() {
        try {
            DbHelper.getInstance(ctx).wipeAll();
            File dir = new File(ctx.getFilesDir(), "backups");
            File[] files = dir.listFiles();
            if (files != null) {
                for (File f : files) f.delete();
            }
            dir.delete();
            prefs(ctx).edit().clear().commit();
            return new JSONObject().put("ok", true).toString();
        } catch (Throwable t) {
            return fail(t);
        }
    }

    static String safeName(String name) {
        String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (n.isEmpty() || n.startsWith(".")) n = "gastos" + n;
        return n.length() > 100 ? n.substring(0, 100) : n;
    }

    static String safeMime(String mime) {
        if (mime != null && mime.matches("[A-Za-z0-9.+-]{1,60}/[A-Za-z0-9.+-]{1,60}")) return mime;
        return "application/octet-stream";
    }

    /** Conserva solo las {@code keep} copias mas recientes. */
    private static void rotateBackups(File dir, int keep) {
        try {
            File[] files = dir.listFiles((d, name) -> name.startsWith("gastos-") && name.endsWith(".db"));
            if (files == null || files.length <= keep) return;
            Arrays.sort(files, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
            for (int i = keep; i < files.length; i++) files[i].delete();
        } catch (Throwable ignored) {
            // La rotacion es mejor-esfuerzo.
        }
    }

    // =================== Utilidades estaticas (MainActivity) ===================

    static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean isLockOn(Context c) {
        try {
            return prefs(c).getBoolean(PREF_LOCK, false);
        } catch (Throwable t) {
            return false;
        }
    }

    // =================== Internos ===================

    private Intent appDetails() {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", ctx.getPackageName(), null));
    }

    private boolean launch(Intent i) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            return true;
        } catch (Throwable t) {
            // ActivityNotFoundException o SecurityException: se usa el siguiente destino.
            return false;
        }
    }

    private static String opened(String what) throws JSONException {
        return new JSONObject().put("ok", true).put("opened", what).toString();
    }

    private static void copyFile(File from, File to) throws java.io.IOException {
        try (InputStream in = new FileInputStream(from); FileOutputStream out = new FileOutputStream(to)) {
            byte[] buf = new byte[64 * 1024];
            int r;
            while ((r = in.read(buf)) > 0) out.write(buf, 0, r);
            out.getFD().sync();
        }
    }

    // ---- parametros ----

    private static JSONArray parseParams(String json) throws JSONException {
        if (json == null || json.trim().isEmpty()) return new JSONArray();
        return new JSONArray(json);
    }

    private static JSONArray paramsOf(JSONObject stmt) throws JSONException {
        Object p = stmt.opt("params");
        if (p == null || p == JSONObject.NULL) return new JSONArray();
        if (p instanceof JSONArray) return (JSONArray) p;
        throw new BridgeException("bad_sql", "params debe ser un arreglo");
    }

    private static JSONArray parseStatements(String json) throws JSONException {
        JSONArray a = new JSONArray(json);
        if (a.length() > MAX_STATEMENTS) throw new BridgeException("bad_sql", "demasiadas sentencias");
        return a;
    }

    /** Enlaza tipado: entero->bindLong, decimal->bindDouble, string->bindString, null->bindNull, bool->0/1. */
    static void bindAll(SQLiteProgram p, JSONArray params) throws JSONException {
        for (int i = 0; i < params.length(); i++) {
            Object v = params.get(i);
            int idx = i + 1;
            if (v == null || v == JSONObject.NULL) {
                p.bindNull(idx);
            } else if (v instanceof Integer || v instanceof Long || v instanceof Short || v instanceof Byte) {
                p.bindLong(idx, ((Number) v).longValue());
            } else if (v instanceof Double || v instanceof Float) {
                double dv = ((Number) v).doubleValue();
                if (Double.isNaN(dv) || Double.isInfinite(dv)) p.bindNull(idx);
                else p.bindDouble(idx, dv);
            } else if (v instanceof Boolean) {
                p.bindLong(idx, ((Boolean) v) ? 1L : 0L);
            } else if (v instanceof String) {
                p.bindString(idx, (String) v);
            } else {
                throw new BridgeException("bad_sql", "tipo de parametro no soportado en la posicion " + i);
            }
        }
    }

    // ---- ejecucion ----

    private static JSONObject runQuery(SQLiteDatabase d, String sql, final JSONArray params) throws JSONException {
        SQLiteDatabase.CursorFactory factory = new SQLiteDatabase.CursorFactory() {
            @Override
            public Cursor newCursor(SQLiteDatabase db, SQLiteCursorDriver driver, String editTable, SQLiteQuery query) {
                try {
                    bindAll(query, params);
                } catch (JSONException e) {
                    throw new IllegalArgumentException(e.getMessage());
                }
                return new SQLiteCursor(driver, editTable, query);
            }
        };
        Cursor c = d.rawQueryWithFactory(factory, sql, null, null);
        try {
            int cols = c.getColumnCount();
            String[] names = c.getColumnNames();
            JSONArray rows = new JSONArray();
            boolean truncated = false;
            while (c.moveToNext()) {
                if (rows.length() >= MAX_ROWS) {
                    truncated = true;
                    break;
                }
                JSONObject row = new JSONObject();
                for (int i = 0; i < cols; i++) {
                    switch (c.getType(i)) {
                        case Cursor.FIELD_TYPE_INTEGER:
                            row.put(names[i], c.getLong(i));
                            break;
                        case Cursor.FIELD_TYPE_FLOAT: {
                            double dv = c.getDouble(i);
                            if (Double.isNaN(dv) || Double.isInfinite(dv)) row.put(names[i], JSONObject.NULL);
                            else row.put(names[i], dv);
                            break;
                        }
                        case Cursor.FIELD_TYPE_STRING:
                            row.put(names[i], c.getString(i));
                            break;
                        case Cursor.FIELD_TYPE_BLOB:
                            row.put(names[i], Base64.encodeToString(c.getBlob(i), Base64.NO_WRAP));
                            break;
                        default:
                            row.put(names[i], JSONObject.NULL);
                    }
                }
                rows.put(row);
            }
            return new JSONObject().put("rows", rows).put("truncated", truncated);
        } finally {
            c.close();
        }
    }

    /** Ejecuta una sentencia de escritura dentro de una transaccion ya abierta. */
    private static JSONObject runExec(SQLiteDatabase d, String sql, JSONArray params, SqlGuard.Kind kind)
            throws JSONException {
        SQLiteStatement st = d.compileStatement(sql);
        try {
            bindAll(st, params);
            long changes;
            long lastId = 0;
            if (kind == SqlGuard.Kind.INSERT) {
                long id = st.executeInsert();
                changes = DatabaseUtils.longForQuery(d, "SELECT changes()", null);
                lastId = id > 0 ? id : 0;
            } else {
                changes = st.executeUpdateDelete();
            }
            return new JSONObject().put("changes", changes).put("lastId", lastId);
        } finally {
            st.close();
        }
    }

    // ---- errores ----

    static final class BridgeException extends JSONException {
        final String code;

        BridgeException(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    private static SqlGuard.Kind guard(String sql, int mode) throws BridgeException {
        try {
            return SqlGuard.check(sql, mode);
        } catch (SqlGuard.GuardException e) {
            throw new BridgeException(e.code, e.getMessage());
        }
    }

    /** Respuesta de error con codigo y mensaje genericos: nunca SQL, rutas ni datos. */
    private static String fail(Throwable t) {
        String code;
        if (t instanceof BridgeException) code = ((BridgeException) t).code;
        else if (t instanceof SQLiteConstraintException) code = "constraint";
        else if (t instanceof SQLiteDiskIOException || t instanceof SQLiteFullException
                || t instanceof SQLiteDatabaseCorruptException || t instanceof SQLiteCantOpenDatabaseException
                || t instanceof java.io.IOException) code = "io";
        else if (t instanceof android.database.sqlite.SQLiteException || t instanceof JSONException
                || t instanceof IllegalArgumentException) code = "bad_sql";
        else code = "io";
        // Registro local solo con el tipo de error, sin mensaje (puede contener SQL o rutas).
        android.util.Log.w("GastosDB", "bridge error " + code + " " + t.getClass().getSimpleName());
        String msg;
        switch (code) {
            case "forbidden": msg = "operacion no permitida"; break;
            case "constraint": msg = "restriccion de datos incumplida"; break;
            case "bad_sql": msg = "consulta invalida"; break;
            default: msg = "error de almacenamiento";
        }
        return error(code, msg);
    }

    private static String error(String code, String msg) {
        try {
            return new JSONObject().put("ok", false).put("error", code).put("message", msg).toString();
        } catch (Throwable ignored) {
            return "{\"ok\":false,\"error\":\"io\",\"message\":\"error interno\"}";
        }
    }
}
