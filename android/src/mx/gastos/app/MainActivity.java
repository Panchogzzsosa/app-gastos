package mx.gastos.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String BASE_PATH = "/gastos/";
    private static final String CSP = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; "
            + "img-src 'self' data:; frame-src 'none'; object-src 'none'; connect-src 'none'; "
            + "base-uri 'none'; form-action 'none'";
    private static final long RELOCK_AFTER_MS = 30_000L;
    private static final int AUTHENTICATORS =
            BiometricManager.Authenticators.BIOMETRIC_STRONG | BiometricManager.Authenticators.DEVICE_CREDENTIAL;

    private FrameLayout root;
    private WebView web;
    private LinearLayout lockView;
    private TextView lockMessage;
    private boolean locked = false;
    private boolean authenticating = false;
    private long stoppedAt = 0L;
    private CancellationSignal authSignal;
    private String insetsScript = null;
    private Button securityButton;
    private CancellationSignal confirmSignal;
    private ValueCallback<Uri[]> fileCallback;

    private static final int REQ_FILE = 6001;
    private static final AtomicInteger SAVE_CODES = new AtomicInteger(7000);
    private static final ConcurrentHashMap<Integer, PendingSave> SAVES = new ConcurrentHashMap<>();
    static volatile MainActivity current;

    private static final class PendingSave {
        final String token;
        final byte[] bytes;

        PendingSave(String token, byte[] bytes) {
            this.token = token;
            this.bytes = bytes;
        }
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        current = this;
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);

        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);

        int background = Color.rgb(13, 15, 18);
        // Edge-to-edge: la web recibe los insets como variables CSS.
        getWindow().setDecorFitsSystemWindows(false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarContrastEnforced(false);

        root = new FrameLayout(this);
        root.setBackgroundColor(background);
        web = new WebView(this);
        web.setBackgroundColor(background);
        configureWebView(web);
        web.addJavascriptInterface(new DbBridge(getApplicationContext()), "GastosDB");
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));

        buildLockView(background);
        root.addView(lockView, new FrameLayout.LayoutParams(-1, -1));
        lockView.setVisibility(View.GONE);

        root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            float d = getResources().getDisplayMetrics().density;
            int imeBottom = ime.bottom;
            // Con teclado, el WebView se encoge hasta el teclado y no necesita el inset inferior.
            v.setPadding(0, 0, 0, imeBottom);
            int bottom = imeBottom > 0 ? 0 : bars.bottom;
            insetsScript = "(function(){var s=document.documentElement.style;"
                    + "s.setProperty('--safe-top','" + (bars.top / d) + "px');"
                    + "s.setProperty('--safe-right','" + (bars.right / d) + "px');"
                    + "s.setProperty('--safe-bottom','" + (bottom / d) + "px');"
                    + "s.setProperty('--safe-left','" + (bars.left / d) + "px');})()";
            applyInsets();
            return WindowInsets.CONSUMED;
        });
        setContentView(root);
        try {
            WindowInsetsController wic = getWindow().getInsetsController();
            if (wic != null) {
                // Iconos claros sobre fondo oscuro.
                wic.setSystemBarsAppearance(0,
                        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
            }
        } catch (Throwable ignored) {
            // Solo estetico.
        }

        if (DbBridge.isLockOn(this)) lockNow(); // arranque en frio con bloqueo activo
        if (state == null || web.restoreState(state) == null) {
            web.loadUrl("https://" + HOST + BASE_PATH + "index.html");
        }
    }

    // ---------------- WebView seguro ----------------

    private void configureWebView(WebView w) {
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setGeolocationEnabled(false);
        s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSafeBrowsingEnabled(false);
        installChromeClient(w);
        w.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                try {
                    return serve(request);
                } catch (Throwable t) {
                    return blocked(500, "Error");
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                // Solo se permite navegar dentro de nuestro propio host y ruta; todo lo demas se bloquea.
                Uri u = request.getUrl();
                boolean own = "https".equals(u.getScheme()) && HOST.equals(u.getHost())
                        && u.getPath() != null && u.getPath().startsWith(BASE_PATH);
                return !own;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                applyInsets();
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                runOnUiThread(MainActivity.this::recreate);
                return true;
            }
        });
    }

    private void installChromeClient(WebView w) {
        w.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                    WebChromeClient.FileChooserParams params) {
                if (fileCallback != null) {
                    fileCallback.onReceiveValue(null);
                    fileCallback = null;
                }
                if (locked) {
                    callback.onReceiveValue(null);
                    return true;
                }
                fileCallback = callback;
                try {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    i.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"application/octet-stream", "*/*"});
                    startActivityForResult(i, REQ_FILE);
                } catch (Throwable t) {
                    fileCallback.onReceiveValue(null);
                    fileCallback = null;
                }
                return true;
            }
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE) {
            ValueCallback<Uri[]> cb = fileCallback;
            fileCallback = null;
            if (cb != null) {
                Uri[] result = null;
                try {
                    result = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                } catch (Throwable ignored) {
                    // Se entrega null (cancelado).
                }
                cb.onReceiveValue(result);
            }
            return;
        }
        final PendingSave p = SAVES.remove(requestCode);
        if (p == null) return;
        final Uri uri = data == null ? null : data.getData();
        if (resultCode != RESULT_OK || uri == null) {
            saveDone(p.token, false, "cancelled");
            return;
        }
        new Thread(() -> {
            boolean ok = false;
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                if (out != null) {
                    out.write(p.bytes);
                    out.flush();
                    ok = true;
                }
            } catch (Throwable ignored) {
                ok = false;
            }
            saveDone(p.token, ok, ok ? null : "io");
        }, "gastos-save").start();
    }

    private void saveDone(String token, boolean ok, String error) {
        final String js = "if(typeof window.__gastosSaveDone==='function')window.__gastosSaveDone('" + token + "',"
                + (ok ? "{ok:true}" : "{ok:false,error:'" + error + "'}") + ")";
        runOnUiThread(() -> {
            try {
                if (web != null) web.evaluateJavascript(js, null);
            } catch (Throwable ignored) {
                // Actividad destruida: JS ya no escucha.
            }
        });
    }

    /** Lanza el selector de guardado. Devuelve false si no hay actividad visible. */
    static boolean startSave(String token, String name, String mime, byte[] bytes) {
        final MainActivity a = current;
        if (a == null) return false;
        final int code = SAVE_CODES.incrementAndGet();
        SAVES.put(code, new PendingSave(token, bytes));
        a.runOnUiThread(() -> {
            try {
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(mime);
                i.putExtra(Intent.EXTRA_TITLE, name);
                a.startActivityForResult(i, code);
            } catch (Throwable t) {
                SAVES.remove(code);
                a.saveDone(token, false, "io");
            }
        });
        return true;
    }

    private WebResourceResponse serve(WebResourceRequest request) {
        Uri url = request.getUrl();
        String scheme = url.getScheme();
        if ("data".equals(scheme) || "blob".equals(scheme) || "about".equals(scheme)) return null;
        if (!"https".equals(scheme) || !HOST.equals(url.getHost())) return blocked(403, "Forbidden");
        if (!"GET".equals(request.getMethod())) return blocked(405, "Method Not Allowed");
        String path = url.getPath();
        if (path == null || !path.startsWith(BASE_PATH) || path.contains("..") || path.contains("\\")) {
            return blocked(404, "Not Found");
        }
        String asset = path.substring(BASE_PATH.length());
        if (asset.isEmpty() || asset.endsWith("/")) asset = asset + "index.html";
        String mime = mime(asset);
        // El puente solo debe vivir en el frame principal: no se sirven documentos HTML a subframes.
        if (!request.isForMainFrame() && mime.equals("text/html")) return blocked(403, "Forbidden");
        try {
            Map<String, String> headers = new HashMap<>();
            if (mime.equals("text/html")) headers.put("Content-Security-Policy", CSP);
            headers.put("X-Content-Type-Options", "nosniff");
            String enc = mime.startsWith("text/") || mime.equals("application/json") || mime.equals("image/svg+xml")
                    ? "UTF-8" : null;
            return new WebResourceResponse(mime, enc, 200, "OK", headers, getAssets().open(asset));
        } catch (IOException e) {
            return blocked(404, "Not Found");
        }
    }

    private static WebResourceResponse blocked(int code, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", code, reason, null, null);
    }

    private static String mime(String asset) {
        String a = asset.toLowerCase(Locale.ROOT);
        if (a.endsWith(".html")) return "text/html";
        if (a.endsWith(".js") || a.endsWith(".mjs")) return "text/javascript";
        if (a.endsWith(".css")) return "text/css";
        if (a.endsWith(".json")) return "application/json";
        if (a.endsWith(".svg")) return "image/svg+xml";
        if (a.endsWith(".woff2")) return "font/woff2";
        if (a.endsWith(".woff")) return "font/woff";
        if (a.endsWith(".ttf")) return "font/ttf";
        if (a.endsWith(".png")) return "image/png";
        if (a.endsWith(".jpg") || a.endsWith(".jpeg")) return "image/jpeg";
        if (a.endsWith(".webp")) return "image/webp";
        if (a.endsWith(".ico")) return "image/x-icon";
        return "text/plain";
    }

    private void applyInsets() {
        if (insetsScript != null && web != null) web.evaluateJavascript(insetsScript, null);
    }

    // ---------------- Bloqueo biometrico ----------------

    private void buildLockView(int background) {
        lockView = new LinearLayout(this);
        lockView.setOrientation(LinearLayout.VERTICAL);
        lockView.setGravity(Gravity.CENTER);
        lockView.setBackgroundColor(background);
        lockView.setClickable(true);
        int pad = (int) (24 * getResources().getDisplayMetrics().density);
        lockView.setPadding(pad, pad, pad, pad);
        TextView title = new TextView(this);
        title.setText("Gastos bloqueado");
        title.setTextColor(Color.rgb(236, 232, 224));
        title.setTextSize(22);
        title.setGravity(Gravity.CENTER);
        lockMessage = new TextView(this);
        lockMessage.setTextColor(Color.rgb(168, 164, 156));
        lockMessage.setTextSize(15);
        lockMessage.setGravity(Gravity.CENTER);
        lockMessage.setPadding(0, pad / 2, 0, pad);
        Button retry = new Button(this);
        retry.setText("Desbloquear");
        retry.setMinimumHeight((int) (48 * getResources().getDisplayMetrics().density));
        retry.setOnClickListener(v -> authenticate());
        securityButton = new Button(this);
        securityButton.setText("Abrir ajustes de seguridad");
        securityButton.setMinimumHeight((int) (48 * getResources().getDisplayMetrics().density));
        securityButton.setVisibility(View.GONE);
        securityButton.setOnClickListener(v -> {
            try {
                startActivity(new Intent(Settings.ACTION_SECURITY_SETTINGS));
            } catch (ActivityNotFoundException e) {
                try {
                    startActivity(new Intent(Settings.ACTION_SETTINGS));
                } catch (Throwable ignored) {
                    // Sin ajustes disponibles.
                }
            }
        });
        lockView.addView(title);
        lockView.addView(lockMessage);
        lockView.addView(retry);
        lockView.addView(securityButton);
    }

    private void lockNow() {
        locked = true;
        lockView.setVisibility(View.VISIBLE);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        lockMessage.setText("");
    }

    private void unlock() {
        locked = false;
        authenticating = false;
        lockView.setVisibility(View.GONE);
        web.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
    }

    static int canAuthenticate(android.content.Context c) {
        BiometricManager bm = c.getSystemService(BiometricManager.class);
        return bm == null ? BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE : bm.canAuthenticate(AUTHENTICATORS);
    }

    /**
     * Pide autenticacion al usuario para una accion sensible. Se llama desde el hilo del puente (no el principal)
     * y bloquea hasta el resultado. Devuelve "ok", "cancelled", "timeout" o "unavailable".
     */
    static String confirmUser(String title) {
        final MainActivity a = current;
        if (a == null) return "unavailable";
        final CountDownLatch latch = new CountDownLatch(1);
        final AtomicReference<String> res = new AtomicReference<>("cancelled");
        a.runOnUiThread(() -> a.runConfirm(title, res, latch));
        try {
            if (!latch.await(120, TimeUnit.SECONDS)) {
                a.runOnUiThread(() -> {
                    if (a.confirmSignal != null) a.confirmSignal.cancel();
                });
                return "timeout";
            }
        } catch (InterruptedException e) {
            return "cancelled";
        }
        return res.get();
    }

    private void runConfirm(String title, AtomicReference<String> res, CountDownLatch latch) {
        try {
            if (locked) {
                res.set("unavailable");
                latch.countDown();
                return;
            }
            int can = canAuthenticate(this);
            if (can == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
                    || can == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) {
                res.set("ok"); // sin credencial no hay nada que confirmar
                latch.countDown();
                return;
            }
            if (can != BiometricManager.BIOMETRIC_SUCCESS) {
                res.set("unavailable");
                latch.countDown();
                return;
            }
            confirmSignal = new CancellationSignal();
            new BiometricPrompt.Builder(this)
                    .setTitle(title)
                    .setAllowedAuthenticators(AUTHENTICATORS)
                    .build()
                    .authenticate(confirmSignal, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            res.set("ok");
                            latch.countDown();
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, CharSequence errString) {
                            res.set("cancelled");
                            latch.countDown();
                        }
                    });
        } catch (Throwable t) {
            res.set("unavailable");
            latch.countDown();
        }
    }

    private void authenticate() {
        if (!locked || authenticating) return;
        try {
            int can = canAuthenticate(this);
            if (can == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED
                    || can == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) {
                // Bloqueo activo pero sin credencial de pantalla: no se abre en silencio.
                securityButton.setVisibility(View.VISIBLE);
                lockMessage.setText("El bloqueo de Gastos esta activado, pero este telefono no tiene huella, "
                        + "rostro, PIN ni patron. Configura un bloqueo de pantalla en los ajustes del telefono "
                        + "y vuelve a intentar.");
                return;
            }
            securityButton.setVisibility(View.GONE);
            if (can != BiometricManager.BIOMETRIC_SUCCESS) {
                lockMessage.setText("La autenticacion no esta disponible ahora. Intenta de nuevo.");
                return;
            }
            authenticating = true;
            authSignal = new CancellationSignal();
            BiometricPrompt prompt = new BiometricPrompt.Builder(this)
                    .setTitle("Desbloquear Gastos")
                    .setAllowedAuthenticators(AUTHENTICATORS)
                    .build();
            prompt.authenticate(authSignal, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    unlock();
                }

                @Override
                public void onAuthenticationError(int errorCode, CharSequence errString) {
                    authenticating = false;
                    lockMessage.setText(errString == null ? "" : errString.toString());
                }

                @Override
                public void onAuthenticationFailed() {
                    // El sistema permite reintentar dentro del mismo dialogo.
                }
            });
        } catch (Throwable t) {
            authenticating = false;
            lockMessage.setText("No se pudo iniciar la autenticacion.");
        }
    }

    // ---------------- Ciclo de vida ----------------

    @Override
    protected void onStop() {
        super.onStop();
        stoppedAt = SystemClock.elapsedRealtime();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        if (DbBridge.isLockOn(this)) {
            if (!locked && stoppedAt != 0L && SystemClock.elapsedRealtime() - stoppedAt >= RELOCK_AFTER_MS) {
                lockNow();
            }
            if (locked) authenticate();
        } else if (locked) {
            unlock();
        }
        stoppedAt = 0L;
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (locked) {
            moveTaskToBack(true);
            return;
        }
        web.evaluateJavascript("(() => { const d = document.querySelector('dialog[open]'); if (!d) return false; d.close(); return true; })()", closed -> {
            if ("true".equals(closed)) return;
            if (web.canGoBack()) web.goBack();
            else super.onBackPressed();
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        web.saveState(state);
    }

    @Override
    protected void onDestroy() {
        if (current == this) current = null;
        if (authSignal != null) authSignal.cancel();
        if (confirmSignal != null) confirmSignal.cancel();
        if (fileCallback != null) {
            fileCallback.onReceiveValue(null);
            fileCallback = null;
        }
        root.removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
