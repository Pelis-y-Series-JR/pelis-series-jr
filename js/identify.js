// Identificación del título a partir de una captura de pantalla con Claude
// (visión + búsqueda web). Devuelve título, año y si es película o serie;
// los detalles completos se piden después a TMDB.
import Anthropic from "./vendor/anthropic-sdk.js";
import { getSettings } from "./settings.js";

const SYSTEM = `Eres un experto en cine y series. Recibes una captura de pantalla de un móvil Android (normalmente de Instagram, TikTok o similar) donde aparece una película o una serie, a menudo sin el título.

Tu tarea: averiguar exactamente qué película o serie es. Fíjate en todo: texto en pantalla, nombre de la cuenta, descripción, hashtags, logotipos de plataformas, actores reconocibles, escenario y estilo. Si no estás seguro, usa la búsqueda web (por ejemplo, busca la frase o los actores que aparecen) para confirmarlo.

Responde SOLO con un objeto JSON, sin texto antes ni después, con esta forma:
{"found": true, "title": "título en España si existe", "original_title": "título original", "year": "AAAA", "type": "movie" o "tv", "confidence": "alta" | "media" | "baja", "reason": "una frase breve explicando cómo lo has identificado", "alternatives": [{"title": "...", "year": "AAAA", "type": "movie" o "tv"}]}

Si no consigues identificarlo, responde {"found": false, "reason": "..."}.`;

/** Reduce la imagen para ahorrar coste y tiempo (máx. 1568 px). */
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

export async function identifyFromImage(image, hint = "") {
  const { anthropicKey, model } = getSettings();
  if (!anthropicKey) throw new Error("Falta la clave de Anthropic (Ajustes).");
  const client = new Anthropic({ apiKey: anthropicKey, dangerouslyAllowBrowser: true });

  const messages = [
    {
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: image.mediaType, data: image.base64 } },
        { type: "text", text: hint ? `¿Qué película o serie es? Pista del usuario: ${hint}` : "¿Qué película o serie es?" },
      ],
    },
  ];

  let response;
  // La búsqueda web puede pausar el turno (pause_turn); se continúa hasta 3 veces.
  for (let i = 0; i < 4; i++) {
    response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      system: SYSTEM,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      tools: [
        {
          type: "web_search_20260318",
          name: "web_search",
          max_uses: 5,
          user_location: { type: "approximate", country: "ES", city: "Madrid", timezone: "Europe/Madrid" },
        },
      ],
      messages,
    });
    if (response.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: response.content });
  }

  if (response.stop_reason === "refusal") throw new Error("Claude no ha podido analizar esta imagen.");
  const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  return parseJson(text);
}
