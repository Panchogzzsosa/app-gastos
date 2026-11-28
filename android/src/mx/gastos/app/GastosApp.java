package mx.gastos.app;

import android.app.Application;

/** Crea el singleton de DbHelper y purga crudo procesado antiguo en segundo plano. */
public final class GastosApp extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        try {
            DbHelper.getInstance(this);
        } catch (Throwable ignored) {
            // La DB se reintenta de forma perezosa en el primer uso.
        }
        new Thread(() -> {
            try {
                DbHelper.getInstance(this).purgeProcessed(DbHelper.retentionDays());
            } catch (Throwable ignored) {
                // La retencion es mejor-esfuerzo.
            }
        }, "gastos-retention").start();
    }
}
