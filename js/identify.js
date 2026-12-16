// Identificación del título a partir de una captura de pantalla con Google
// Gemini (visión + búsqueda en Google), usando el nivel GRATUITO de la API.
// Devuelve título, año y si es película o serie; los detalles completos se
// piden después a TMDB.
import { getSettings } from "./settings.js";

const API = "https://generativelanguage.googleapis.com/v1beta/models/";

// Modelos gratuitos, en orden de preferencia. La búsqueda en Google solo es
// gratis en la familia 2.5 (unas 500 consultas al día, compartidas entre ambos).
// Si uno falla o agota su cupo diario se prueba el siguiente.
const MODELS = [
  { id: "gemini-2.5-flash", search: true },
  { id: "gemini-2.5-flash-lite", search: true },
  { id: "gemini-3.5-flash", search: false },
];

export class QuotaError extends Error {}
const system = () => `Hoy es ${new Date().toISOString().slice(0, 10)}. Eres un experto en cine y series. Recibes una captura de pantalla de un móvil Android (normalmente de Instagram, TikTok o similar) donde aparece una película o una serie, a menudo sin el título.

Tu tarea: averiguar exactamente qué película o serie es. Fíjate en todo: texto en pantalla, nombre de la cuenta, descripción, hashtags, logotipos de plataformas, actores reconocibles, escenario y estilo. Si no estás seguro, usa la búsqueda en Google (por ejemplo, busca la frase o los actores que aparecen) para confirmarlo. Ten en cuenta que puede ser un estreno muy reciente que no conoces: si en la imagen aparece un título escrito, búscalo en Google junto con la plataforma (Netflix, Prime Video, etc.) antes de descartarlo, y comprueba si es película o serie y su año.

Responde SOLO con un objeto JSON, sin texto antes ni después, con esta forma:
{"found": true, "title": "título en España si existe", "original_title": "título original", "year": "AAAA", "type": "movie" o "tv", "confidence": "alta" | "media" | "baja", "reason": "una frase breve explicando cómo lo has identificado", "visible_text": "título tal como aparece escrito en la imagen, si aparece", "alternatives": [{"title": "...", "year": "AAAA", "type": "movie" o "tv"}]}

Si no consigues identificarlo, responde {"found": false, "visible_text": "título escrito en la imagen si lo hay", "reason": "..."}.`;

/** Reduce la imagen para ahorrar cupo y tiempo (máx. 1568 px). */
export async function prepareImage(file, maxSide = 1568, quality = 0.85) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  return { dataUrl, base64: dataUrl.split(",")[1], mediaType: "image/jpeg" };
}

function parseJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("La respuesta no tiene el formato esperado.");
  return JSON.parse(text.slice(start, end + 1));
}

async function callGemini(model, key, image, hint) {
  const body = {
    systemInstruction: { parts: [{ text: system() }] },
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: image.mediaType, data: image.base64 } },
          { text: hint ? `¿Qué película o serie es? Pista del usuario: ${hint}` : "¿Qué película o serie es?" },
        ],
      },
    ],
  };
  if (model.search) body.tools = [{ google_search: {} }];
  const res = await fetch(`${API}${model.id}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || "";
    const err = new Error(`Gemini respondió ${res.status}: ${msg}`);
    err.status = res.status;
    err.badKey = /api key not valid|API_KEY_INVALID|permission denied|PERMISSION_DENIED/i.test(msg + (data?.error?.status || "")) && res.status !== 429;
    throw err;
  }
  if (data.promptFeedback?.blockReason) throw new Error("Gemini no ha podido analizar esta imagen.");
  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("\n");
  if (!text) throw new Error("Gemini no ha devuelto respuesta.");
  return parseJson(text);
}

export async function identifyFromImage(image, hint = "") {
  const { geminiKey } = getSettings();
  if (!geminiKey) throw new Error("Falta la clave de Gemini (Ajustes).");
  let last;
  let allQuota = true;
  for (const model of MODELS) {
    try {
      return await callGemini(model, geminiKey, image, hint);
    } catch (e) {
      console.warn(model.id, e);
      if (e.badKey || e.status === 401 || e.status === 403) {
        throw new Error("La clave de Gemini no es válida. Revísala en Ajustes.");
      }
      if (e.status !== 429) allQuota = false;
      last = e;
    }
  }
  if (allQuota) throw new QuotaError("Has llegado al límite gratis de Gemini por hoy (se renueva cada día). Búscalo a mano.");
  throw last;
}
