package mx.gastos.app;

import android.app.Notification;
import android.content.ComponentName;
import android.content.ContentValues;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;

/**
 * Captura minima: guarda el texto crudo de avisos de la lista blanca en SQLite.
 * Sin red, sin parseo. Todo dentro de try/catch: nunca debe tirar el proceso.
 */
public final class CaptureService extends NotificationListenerService {
    /** Lista blanca por defecto; meta 'package_allowlist' (JSON array o texto separado por comas) la reemplaza. */
    static final String[] DEFAULT_ALLOWLIST = {"com.bancomer.mbanking"};
    static final int MAX_FIELD = 4096;
    static final int MAX_INSERTS_PER_MINUTE = 60;

    private static volatile boolean connected = false;
    private static final Object LIMIT_LOCK = new Object();
    private static long windowStart = 0L;
    private static int windowCount = 0;
    private static long lastDropLogAt = 0L;

    private static final Object ALLOW_LOCK = new Object();
    private static Set<String> cachedAllow = null;
    private static long cachedAllowAt = 0L;

    static boolean isConnected() {
        return connected;
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        connected = true;
        try {
            DbHelper db = DbHelper.getInstance(this);
            db.logEvent("connected", null);
            recoverActive(db);
            db.purgeProcessed(DbHelper.retentionDays());
        } catch (Throwable ignored) {
            // Nunca propagar.
        }
    }

    @Override
    public void onListenerDisconnected() {
        super.onListenerDisconnected();
        connected = false;
        try {
            DbHelper db = DbHelper.getInstance(this);
            db.logEvent("disconnected", null);
            try {
                requestRebind(new ComponentName(this, CaptureService.class));
                db.logEvent("rebind", "requested");
            } catch (Throwable t) {
                db.logEvent("rebind", "failed");
            }
        } catch (Throwable ignored) {
            // Nunca propagar.
        }
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            handle(DbHelper.getInstance(this), sbn);
        } catch (Throwable ignored) {
            // Nunca propagar.
        }
    }

    private void recoverActive(DbHelper db) {
        try {
            StatusBarNotification[] active = getActiveNotifications();
            if (active == null) return;
            for (StatusBarNotification sbn : active) {
                try {
                    handle(db, sbn);
                } catch (Throwable ignored) {
                    // Una mala notificacion no impide procesar las demas.
                }
            }
        } catch (Throwable ignored) {
            // getActiveNotifications puede fallar si el listener se desconecta.
        }
    }

    private void handle(DbHelper db, StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || !allowlist(db).contains(pkg)) return;
        Notification n = sbn.getNotification();
        if (n == null) return;

        Bundle ex = n.extras;
        String title = text(ex, Notification.EXTRA_TITLE);
        String body = text(ex, Notification.EXTRA_TEXT);
        String big = text(ex, Notification.EXTRA_BIG_TEXT);
        String sub = text(ex, Notification.EXTRA_SUB_TEXT);

        boolean allEmpty = isEmpty(title) && isEmpty(body) && isEmpty(big) && isEmpty(sub);
        // Resumen de grupo vacio: no aporta nada.
        if (allEmpty && (n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;

        // OTP / claves: no se guarda el texto, solo el evento (sin contenido).
        if (looksLikeOtp(title, body, big, sub)) {
            db.logEvent("filtered_otp", pkg);
            return;
        }

        boolean redacted = allEmpty || looksRedacted(title, body, big, sub);

        title = clip(title);
        body = clip(body);
        big = clip(big);
        sub = clip(sub);

        if (!allowInsert()) {
            long now = System.currentTimeMillis();
            boolean log;
            synchronized (LIMIT_LOCK) {
                log = now - lastDropLogAt > 60_000L;
                if (log) lastDropLogAt = now;
            }
            if (log) db.logEvent("dropped_ratelimit", pkg);
            return;
        }

        ContentValues cv = new ContentValues();
        cv.put("package", pkg);
        String key = sbn.getKey();
        cv.put("sbn_key", key == null ? "" : key);
        cv.put("post_time", sbn.getPostTime());
        cv.put("received_at", System.currentTimeMillis());
        putNullable(cv, "title", title);
        putNullable(cv, "text", body);
        putNullable(cv, "big_text", big);
        putNullable(cv, "sub_text", sub);
        cv.put("content_hash", sha256Hex(nz(title) + "|" + nz(body) + "|" + nz(big)));
        cv.put("redacted", redacted ? 1 : 0);

        long id = db.insertRaw(cv);
        if (id != -1) countInsert();
    }

    // ---- lista blanca ----

    private static Set<String> allowlist(DbHelper db) {
        long now = System.currentTimeMillis();
        synchronized (ALLOW_LOCK) {
            if (cachedAllow != null && now - cachedAllowAt < 60_000L) return cachedAllow;
        }
        Set<String> set = new HashSet<>();
        try {
            String raw = db.getMeta("package_allowlist");
            if (raw != null && !raw.trim().isEmpty()) {
                String t = raw.trim();
                if (t.startsWith("[")) {
                    JSONArray arr = new JSONArray(t);
                    for (int i = 0; i < arr.length(); i++) {
                        String p = arr.optString(i, "").trim();
                        if (!p.isEmpty()) set.add(p);
                    }
                } else {
                    for (String p : t.split("[,;\\s]+")) {
                        if (!p.isEmpty()) set.add(p);
                    }
                }
            }
        } catch (Throwable ignored) {
            set.clear();
        }
        if (set.isEmpty()) {
            for (String p : DEFAULT_ALLOWLIST) set.add(p);
        }
        synchronized (ALLOW_LOCK) {
            cachedAllow = set;
            cachedAllowAt = now;
        }
        return set;
    }

    // ---- tasa ----

    private static boolean allowInsert() {
        long now = System.currentTimeMillis();
        synchronized (LIMIT_LOCK) {
            if (now - windowStart >= 60_000L) {
                windowStart = now;
                windowCount = 0;
            }
            return windowCount < MAX_INSERTS_PER_MINUTE;
        }
    }

    private static void countInsert() {
        synchronized (LIMIT_LOCK) {
            windowCount++;
        }
    }

    // ---- texto ----

    private static String text(Bundle ex, String key) {
        if (ex == null) return null;
        try {
            CharSequence cs = ex.getCharSequence(key);
            return cs == null ? null : cs.toString();
        } catch (Throwable t) {
            return null;
        }
    }

    private static boolean isEmpty(String s) {
        return s == null || s.trim().isEmpty();
    }

    private static String nz(String s) {
        return s == null ? "" : s;
    }

    private static String clip(String s) {
        if (s == null) return null;
        if (s.length() <= MAX_FIELD) return s;
        int end = MAX_FIELD;
        if (Character.isHighSurrogate(s.charAt(end - 1))) end--;
        return s.substring(0, end);
    }

    private static void putNullable(ContentValues cv, String col, String v) {
        if (v == null) cv.putNull(col);
        else cv.put(col, v);
    }

    private static String sha256Hex(String s) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(d.length * 2);
            for (byte b : d) {
                sb.append(Character.forDigit((b >> 4) & 0xF, 16)).append(Character.forDigit(b & 0xF, 16));
            }
            return sb.toString();
        } catch (Throwable t) {
            return "nohash-" + s.hashCode();
        }
    }

    // ---- redaccion del sistema (Android 15+) ----

    private static final String[] REDACTION_MARKERS = {
        "sensitive notification content hidden", "notification content hidden", "content hidden",
        "contenido sensible oculto", "contenido de notificacion sensible oculto",
        "contenido de la notificacion oculto", "contenido oculto", "notificacion sensible",
        "contenido confidencial oculto"
    };

    private static boolean looksRedacted(String... parts) {
        String joined = fold(join(parts));
        for (String m : REDACTION_MARKERS) {
            if (joined.contains(m)) return true;
        }
        return false;
    }

    // ---- filtro OTP / claves ----

    private static final String[] OTP_STRONG = {
        "no compartas", "no lo compartas", "no la compartas", "no lo des a nadie", "no lo reveles",
        "clave de un solo uso", "contrasena de un solo uso", "un solo uso", "codigo de verificacion",
        "codigo de seguridad", "codigo de confirmacion", "codigo de autorizacion", "codigo de acceso",
        "clave dinamica", "clave de acceso", "token digital", "verification code", "one-time", "one time",
        "nip temporal", "contrasena temporal", "contrasena dinamica"
    };
    private static final Pattern OTP_WORD = Pattern.compile(
            "\\b(codigo|clave|token|otp|nip|pin|contrasena|password|passcode|verificacion)\\b");
    private static final Pattern LONE_NUMBER = Pattern.compile("(?<![\\d$.,])\\d{4,8}(?![\\d.,])");
    private static final Pattern RASTREO = Pattern.compile("clave de rastreo");

    private static boolean looksLikeOtp(String... parts) {
        try {
            String t = fold(join(parts));
            if (t.isEmpty()) return false;
            t = RASTREO.matcher(t).replaceAll(" ");
            for (String k : OTP_STRONG) {
                if (t.contains(k)) return true;
            }
            return OTP_WORD.matcher(t).find() && LONE_NUMBER.matcher(t).find();
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static String join(String... parts) {
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            if (p != null) sb.append(p).append(' ');
        }
        return sb.toString();
    }

    /** Minusculas y sin acentos, para comparar palabras clave en espanol. */
    private static String fold(String s) {
        String n = Normalizer.normalize(s.toLowerCase(Locale.ROOT), Normalizer.Form.NFD);
        return n.replaceAll("\\p{M}+", "");
    }
}
