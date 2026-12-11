// Funciones que solo existen en la app Android (en la web no hacen nada).
import { Capacitor, registerPlugin } from "./vendor/capacitor-core.js";

export const isNative = Capacitor.isNativePlatform();
const Pelis = isNative ? registerPlugin("PelisNative") : null;

/** Devuelve la captura pendiente ({blob, uri, source}) o null. */
export async function takePendingImage() {
  if (!Pelis) return null;
  const r = await Pelis.getPendingImage();
  if (!r || !r.base64) return null;
  const bin = atob(r.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { blob: new Blob([bytes], { type: r.mimeType || "image/jpeg" }), uri: r.uri, source: r.source };
}

export function onPendingImage(fn) {
  if (Pelis) Pelis.addListener("pendingImage", fn);
}

/** Borra la imagen de la galería. Android muestra su propia confirmación. */
export async function deleteFromGallery(uri) {
  if (!Pelis) return { deleted: false };
  return Pelis.deleteImage({ uri });
}

export async function getWatcher() {
  return Pelis ? Pelis.getWatcher() : { enabled: false };
}

export async function setWatcher(enabled) {
  return Pelis ? Pelis.setWatcher({ enabled }) : { enabled: false };
}

export const testPrompt = () => Pelis?.testPrompt();
export const openAppSettings = () => Pelis?.openAppSettings();
export const requestBatteryUnrestricted = () => Pelis?.requestBatteryUnrestricted();
