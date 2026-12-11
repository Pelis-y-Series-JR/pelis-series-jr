package com.pelisyseriesjr.app;

import android.app.NotificationManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    public static final String ACTION_ADD_SCREENSHOT = "com.pelisyseriesjr.app.ADD_SCREENSHOT";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PelisNativePlugin.class);
        captureIntent(getIntent());
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        captureIntent(intent);
        super.onNewIntent(intent);
    }

    /** Recoge la imagen si la app se abrió desde el aviso de captura o desde "Compartir". */
    private void captureIntent(Intent intent) {
        if (intent == null) return;
        Uri uri = null;
        String source = null;
        if (ACTION_ADD_SCREENSHOT.equals(intent.getAction())) {
            uri = intent.getData();
            source = "screenshot";
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.cancel(ScreenshotWatcherService.PROMPT_NOTIFICATION_ID);
        } else if (Intent.ACTION_SEND.equals(intent.getAction()) && intent.getType() != null && intent.getType().startsWith("image/")) {
            if (Build.VERSION.SDK_INT >= 33) {
                uri = intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
            } else {
                uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            }
            source = "share";
        }
        if (uri != null) {
            PendingStore.set(uri, source);
            // Evita reprocesar la misma imagen si la actividad se recrea
            intent.setAction(Intent.ACTION_MAIN);
        }
    }
}
