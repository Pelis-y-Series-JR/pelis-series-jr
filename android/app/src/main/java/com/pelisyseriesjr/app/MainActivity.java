package com.pelisyseriesjr.app;

import android.app.NotificationManager;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    public static final String ACTION_ADD_SCREENSHOT = "com.pelisyseriesjr.app.ADD_SCREENSHOT";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PelisNativePlugin.class);
        captureIntent(getIntent());
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        keepContentBetweenSystemBars();
    }

    /**
     * Android dibuja la app por detrás de la barra de estado (hora, wifi...) y de la
     * barra de navegación. Dejamos un hueco arriba y abajo del tamaño de esas barras
     * para que el título y el contenido no queden tapados. Con el teclado abierto,
     * el hueco de abajo es la altura del teclado.
     * Importante: en capacitor.config.json, SystemBars.insetsHandling = "disable";
     * si Capacitor también aplicara estos huecos, se sumarían dos veces y la web
     * quedaría reducida a una franja al abrir el teclado.
     */
    private void keepContentBetweenSystemBars() {
        View content = findViewById(android.R.id.content);
        if (content == null) return;
        content.setBackgroundColor(Color.WHITE);
        ViewCompat.setOnApplyWindowInsetsListener(content, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(content);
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
