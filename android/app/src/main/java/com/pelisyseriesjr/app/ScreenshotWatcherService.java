package com.pelisyseriesjr.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.database.ContentObserver;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Size;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Servicio que vigila la galería. Cuando aparece una captura de pantalla nueva,
 * muestra un aviso "¿Añadir esta captura a PelisJR?" con los botones Sí / No.
 */
public class ScreenshotWatcherService extends Service {

    static final String PREFS = "pelisjr";
    static final String PREF_ENABLED = "watcherEnabled";
    static final String CHANNEL_WATCH = "vigilancia";
    static final String CHANNEL_PROMPT = "capturas";
    static final int WATCH_NOTIFICATION_ID = 1;
    static final int PROMPT_NOTIFICATION_ID = 2;

    private ContentObserver observer;
    private final java.util.Set<Long> notifiedIds = new java.util.HashSet<>();
    private final long startedAtSec = System.currentTimeMillis() / 1000 - 5;
    private final Handler handler = new Handler(Looper.getMainLooper());

    /** Diagnóstico visible en Ajustes */
    static volatile boolean running = false;
    static volatile String lastEvent = "";

    public static boolean isEnabled(Context c) {
        return c.getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(PREF_ENABLED, false);
    }

    public static void setEnabled(Context c, boolean enabled) {
        c.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(PREF_ENABLED, enabled).apply();
    }

    public static void start(Context c) {
        ContextCompat.startForegroundService(c, new Intent(c, ScreenshotWatcherService.class));
    }

    public static void stop(Context c) {
        c.stopService(new Intent(c, ScreenshotWatcherService.class));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannels(this);
        Notification n = new NotificationCompat.Builder(this, CHANNEL_WATCH)
                .setSmallIcon(R.drawable.ic_stat_pelis)
                .setContentTitle("PelisJR está atento a tus capturas")
                .setContentText("Te preguntará si quieres añadir cada captura nueva")
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setOngoing(true)
                .setContentIntent(openAppIntent())
                .build();
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(WATCH_NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(WATCH_NOTIFICATION_ID, n);
        }

        observer = new ContentObserver(handler) {
            @Override
            public void onChange(boolean selfChange, Uri uri) {
                checkLatestScreenshot();
                // La captura a veces termina de guardarse un poco después
                handler.postDelayed(ScreenshotWatcherService.this::checkLatestScreenshot, 1500);
            }
        };
        getContentResolver().registerContentObserver(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true, observer);
        if (Build.VERSION.SDK_INT >= 29) {
            for (String vol : MediaStore.getExternalVolumeNames(this)) {
                getContentResolver().registerContentObserver(MediaStore.Images.Media.getContentUri(vol), true, observer);
            }
        }
        running = true;
        lastEvent = "Vigilando desde " + new java.text.SimpleDateFormat("HH:mm", java.util.Locale.getDefault()).format(new java.util.Date());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (observer != null) getContentResolver().unregisterContentObserver(observer);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    static void createChannels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel watch = new NotificationChannel(CHANNEL_WATCH, "Vigilancia de capturas", NotificationManager.IMPORTANCE_MIN);
        watch.setDescription("Aviso fijo mientras PelisJR vigila tus capturas");
        NotificationChannel prompt = new NotificationChannel(CHANNEL_PROMPT, "Captura nueva", NotificationManager.IMPORTANCE_HIGH);
        prompt.setDescription("Pregunta si quieres añadir una captura nueva a PelisJR");
        nm.createNotificationChannel(watch);
        nm.createNotificationChannel(prompt);
    }

    private PendingIntent openAppIntent() {
        Intent i = new Intent(this, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void checkLatestScreenshot() {
        String[] proj;
        String selection;
        if (Build.VERSION.SDK_INT >= 29) {
            proj = new String[] {MediaStore.Images.Media._ID, MediaStore.Images.Media.DISPLAY_NAME, MediaStore.Images.Media.RELATIVE_PATH, MediaStore.Images.Media.DATE_ADDED};
            selection = MediaStore.Images.Media.DATE_ADDED + " >= ? AND " + MediaStore.Images.Media.IS_PENDING + " = 0";
        } else {
            proj = new String[] {MediaStore.Images.Media._ID, MediaStore.Images.Media.DISPLAY_NAME, MediaStore.Images.Media.DATA, MediaStore.Images.Media.DATE_ADDED};
            selection = MediaStore.Images.Media.DATE_ADDED + " >= ?";
        }
        long since = Math.max(startedAtSec, System.currentTimeMillis() / 1000 - 120);
        try (Cursor c = getContentResolver().query(
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI, proj, selection,
                new String[] {String.valueOf(since)}, MediaStore.Images.Media.DATE_ADDED + " DESC")) {
            if (c == null) return;
            int seen = 0;
            while (c.moveToNext() && seen++ < 10) {
                long id = c.getLong(0);
                if (notifiedIds.contains(id)) continue;
                String name = c.getString(1);
                String path = c.getString(2);
                String hay = ((name == null ? "" : name) + " " + (path == null ? "" : path)).toLowerCase(java.util.Locale.ROOT);
                if (!(hay.contains("screenshot") || hay.contains("captur") || hay.contains("screen_shot") || hay.contains("pantallazo"))) continue;
                notifiedIds.add(id);
                lastEvent = "Última captura detectada: " + name;
                showPrompt(ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, id));
                return;
            }
        } catch (SecurityException e) {
            lastEvent = "Sin permiso para ver las fotos";
        } catch (Exception e) {
            lastEvent = "Error al buscar capturas: " + e.getMessage();
        }
    }

    static void showTestPrompt(Context c) {
        createChannels(c);
        Notification n = new NotificationCompat.Builder(c, CHANNEL_PROMPT)
                .setSmallIcon(R.drawable.ic_stat_pelis)
                .setContentTitle("¿Añadir esta captura a PelisJR?")
                .setContentText("Esto es una prueba: así te avisaré cuando hagas una captura")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .build();
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(PROMPT_NOTIFICATION_ID, n);
    }

    private void showPrompt(Uri uri) {
        Intent yes = new Intent(this, MainActivity.class);
        yes.setAction(MainActivity.ACTION_ADD_SCREENSHOT);
        yes.setData(uri);
        yes.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent yesPi = PendingIntent.getActivity(this, 1, yes, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        Intent no = new Intent(this, NoReceiver.class);
        PendingIntent noPi = PendingIntent.getBroadcast(this, 2, no, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_PROMPT)
                .setSmallIcon(R.drawable.ic_stat_pelis)
                .setContentTitle("¿Añadir esta captura a PelisJR?")
                .setContentText("Buscaré qué película o serie es y la guardaré en tu lista")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
                .setAutoCancel(true)
                .setTimeoutAfter(10 * 60 * 1000)
                .setContentIntent(yesPi)
                .addAction(0, "Sí, añadir", yesPi)
                .addAction(0, "No", noPi);

        if (Build.VERSION.SDK_INT >= 29) {
            try {
                Bitmap thumb = getContentResolver().loadThumbnail(uri, new Size(256, 512), null);
                b.setLargeIcon(thumb);
                b.setStyle(new NotificationCompat.BigPictureStyle().bigPicture(thumb).bigLargeIcon((Bitmap) null));
            } catch (Exception ignored) {
            }
        }
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(PROMPT_NOTIFICATION_ID, b.build());
    }
}
