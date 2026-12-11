package com.pelisyseriesjr.app;

import android.net.Uri;

/** Guarda la última imagen recibida (captura detectada o imagen compartida) hasta que la web la recoge. */
public final class PendingStore {
    private static Uri pendingUri;
    private static String pendingSource;

    private PendingStore() {}

    public static synchronized void set(Uri uri, String source) {
        pendingUri = uri;
        pendingSource = source;
    }

    public static synchronized Uri takeUri() {
        Uri u = pendingUri;
        pendingUri = null;
        return u;
    }

    public static synchronized String source() {
        return pendingSource;
    }

    public static synchronized boolean has() {
        return pendingUri != null;
    }
}
