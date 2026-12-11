package com.pelisyseriesjr.app;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Botón "No" del aviso de captura: solo cierra el aviso. */
public class NoReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm != null) nm.cancel(ScreenshotWatcherService.PROMPT_NOTIFICATION_ID);
    }
}
