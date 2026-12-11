package com.pelisyseriesjr.app;

import android.Manifest;
import android.app.PendingIntent;
import android.app.RecoverableSecurityException;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * Puente entre la web (js/native.js) y Android:
 *  - entrega a la web la captura recibida (aviso o "Compartir")
 *  - borra capturas de la galería (Android muestra su confirmación)
 *  - activa / desactiva el aviso al hacer capturas
 */
@CapacitorPlugin(name = "PelisNative")
public class PelisNativePlugin extends Plugin {

    private ActivityResultLauncher<String[]> permsLauncher;
    private ActivityResultLauncher<IntentSenderRequest> deleteLauncher;
    private PluginCall permsCall;
    private PluginCall deleteCall;
    private Uri deleteRetryUri; // Android 10: reintentar tras dar permiso

    @Override
    public void load() {
        permsLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.RequestMultiplePermissions(), this::onPermsResult);
        deleteLauncher = getActivity().registerForActivityResult(
                new ActivityResultContracts.StartIntentSenderForResult(), result -> {
                    if (deleteCall == null) return;
                    boolean ok = result.getResultCode() == android.app.Activity.RESULT_OK;
                    if (ok && deleteRetryUri != null) {
                        try {
                            ok = getContext().getContentResolver().delete(deleteRetryUri, null, null) > 0;
                        } catch (Exception e) {
                            ok = false;
                        }
                    }
                    deleteRetryUri = null;
                    JSObject r = new JSObject();
                    r.put("deleted", ok);
                    deleteCall.resolve(r);
                    deleteCall = null;
                });
        ScreenshotWatcherService.createChannels(getContext());
        if (ScreenshotWatcherService.isEnabled(getContext()) && hasPhotoPermission()) {
            try {
                ScreenshotWatcherService.start(getContext());
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (PendingStore.has()) notifyListeners("pendingImage", new JSObject());
    }

    // ---------- imagen pendiente ----------

    @PluginMethod
    public void getPendingImage(PluginCall call) {
        String source = PendingStore.source();
        Uri uri = PendingStore.takeUri();
        JSObject r = new JSObject();
        if (uri == null) {
            call.resolve(r);
            return;
        }
        try {
            ContentResolver cr = getContext().getContentResolver();
            String mime = cr.getType(uri);
            byte[] bytes;
            try (InputStream in = cr.openInputStream(uri); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                if (in == null) throw new Exception("No se puede abrir la imagen");
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                bytes = out.toByteArray();
            }
            Uri mediaUri = toMediaStoreUri(uri);
            r.put("uri", mediaUri != null ? mediaUri.toString() : uri.toString());
            r.put("source", source);
            r.put("mimeType", mime != null ? mime : "image/jpeg");
            r.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("No se ha podido leer la imagen: " + e.getMessage());
        }
    }

    // ---------- borrar de la galería ----------

    @PluginMethod
    public void deleteImage(PluginCall call) {
        String s = call.getString("uri");
        if (s == null) {
            call.reject("Falta la imagen");
            return;
        }
        Uri uri = Uri.parse(s);
        if (!MediaStore.AUTHORITY.equals(uri.getAuthority())) {
            Uri m = toMediaStoreUri(uri);
            if (m == null) {
                call.reject("No encuentro esta imagen en la galería");
                return;
            }
            uri = m;
        }
        ContentResolver cr = getContext().getContentResolver();
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                PendingIntent pi = MediaStore.createDeleteRequest(cr, Collections.singletonList(uri));
                deleteCall = call;
                deleteLauncher.launch(new IntentSenderRequest.Builder(pi.getIntentSender()).build());
                return;
            }
            int n = cr.delete(uri, null, null);
            JSObject r = new JSObject();
            r.put("deleted", n > 0);
            call.resolve(r);
        } catch (SecurityException se) {
            if (Build.VERSION.SDK_INT == 29 && se instanceof RecoverableSecurityException) {
                deleteCall = call;
                deleteRetryUri = uri;
                deleteLauncher.launch(new IntentSenderRequest.Builder(
                        ((RecoverableSecurityException) se).getUserAction().getActionIntent().getIntentSender()).build());
            } else {
                call.reject("Android no ha permitido borrar la imagen");
            }
        } catch (Exception e) {
            call.reject("No se ha podido borrar: " + e.getMessage());
        }
    }

    /** Convierte una dirección de otra app (p. ej. Google Fotos) en la de la galería del sistema. */
    private Uri toMediaStoreUri(Uri uri) {
        if (MediaStore.AUTHORITY.equals(uri.getAuthority())) return uri;
        if (!hasPhotoPermission()) return null;
        ContentResolver cr = getContext().getContentResolver();
        String name = null;
        long size = -1;
        try (Cursor c = cr.query(uri, new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                name = c.getString(0);
                if (!c.isNull(1)) size = c.getLong(1);
            }
        } catch (Exception ignored) {
        }
        if (name == null) return null;
        String sel = MediaStore.Images.Media.DISPLAY_NAME + " = ?";
        List<String> args = new ArrayList<>();
        args.add(name);
        if (size > 0) {
            sel += " AND " + MediaStore.Images.Media.SIZE + " = ?";
            args.add(String.valueOf(size));
        }
        try (Cursor c = cr.query(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, new String[] {MediaStore.Images.Media._ID},
                sel, args.toArray(new String[0]), MediaStore.Images.Media.DATE_ADDED + " DESC")) {
            if (c != null && c.moveToFirst()) {
                return ContentUris.withAppendedId(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, c.getLong(0));
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    // ---------- aviso al hacer capturas ----------

    @PluginMethod
    public void getWatcher(PluginCall call) {
        JSObject r = new JSObject();
        r.put("enabled", ScreenshotWatcherService.isEnabled(getContext()));
        r.put("photoPermission", hasPhotoPermission());
        r.put("asked", getContext().getSharedPreferences(ScreenshotWatcherService.PREFS, 0).getBoolean("asked", false));
        call.resolve(r);
    }

    @PluginMethod
    public void setWatcher(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getContext().getSharedPreferences(ScreenshotWatcherService.PREFS, 0).edit().putBoolean("asked", true).apply();
        if (!enabled) {
            ScreenshotWatcherService.setEnabled(getContext(), false);
            ScreenshotWatcherService.stop(getContext());
            JSObject r = new JSObject();
            r.put("enabled", false);
            call.resolve(r);
            return;
        }
        List<String> needed = new ArrayList<>();
        for (String p : requiredPermissions()) {
            if (ContextCompat.checkSelfPermission(getContext(), p) != PackageManager.PERMISSION_GRANTED) needed.add(p);
        }
        if (needed.isEmpty()) {
            enableWatcher(call);
        } else {
            permsCall = call;
            permsLauncher.launch(needed.toArray(new String[0]));
        }
    }

    private void onPermsResult(Map<String, Boolean> result) {
        if (permsCall == null) return;
        PluginCall call = permsCall;
        permsCall = null;
        if (hasPhotoPermission()) {
            enableWatcher(call);
        } else {
            ScreenshotWatcherService.setEnabled(getContext(), false);
            JSObject r = new JSObject();
            r.put("enabled", false);
            r.put("reason", "Sin permiso para ver tus fotos no puedo detectar las capturas.");
            call.resolve(r);
        }
    }

    private void enableWatcher(PluginCall call) {
        ScreenshotWatcherService.setEnabled(getContext(), true);
        JSObject r = new JSObject();
        try {
            ScreenshotWatcherService.start(getContext());
            r.put("enabled", true);
        } catch (Exception e) {
            r.put("enabled", false);
            r.put("reason", "Android no ha dejado activar el aviso: " + e.getMessage());
        }
        call.resolve(r);
    }

    private String[] requiredPermissions() {
        List<String> p = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 33) {
            p.add(Manifest.permission.READ_MEDIA_IMAGES);
            p.add(Manifest.permission.POST_NOTIFICATIONS);
        } else {
            p.add(Manifest.permission.READ_EXTERNAL_STORAGE);
            if (Build.VERSION.SDK_INT <= 28) p.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
        }
        return p.toArray(new String[0]);
    }

    private boolean hasPhotoPermission() {
        String p = Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_IMAGES : Manifest.permission.READ_EXTERNAL_STORAGE;
        if (ContextCompat.checkSelfPermission(getContext(), p) == PackageManager.PERMISSION_GRANTED) return true;
        // Android 14+: acceso solo a fotos seleccionadas no basta para vigilar capturas nuevas
        return false;
    }
}
