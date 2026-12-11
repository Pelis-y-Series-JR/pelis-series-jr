package com.pelisyseriesjr.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Vuelve a activar el aviso de capturas al reiniciar el teléfono, si estaba activado. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction()) && ScreenshotWatcherService.isEnabled(context)) {
            try {
                ScreenshotWatcherService.start(context);
            } catch (Exception ignored) {
                // Algunas versiones de Android no permiten arrancarlo aquí; se activará al abrir la app.
            }
        }
    }
}
