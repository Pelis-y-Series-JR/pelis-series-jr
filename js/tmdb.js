// Datos fiables de títulos desde TMDB (themoviedb.org): géneros, sinopsis,
// temporadas, episodios y plataformas por país (datos de JustWatch).
import { getSettings } from "./settings.js";

const BASE = "https://api.themoviedb.org/3";
export const IMG = "https://image.tmdb.org/t/p/";

async function call(path, params = {}) {
  const { tmdbKey, language } = getSettings();
  if (!tmdbKey) throw new Error("Falta la clave de TMDB (Ajustes).");
  const url = new URL(BASE + path);
  url.searchParams.set("language", language);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
  const headers = { accept: "application/json" };
  // Admite tanto la "API Key" corta como el "token de lectura" largo
  if (tmdbKey.length > 60) headers.Authorization = `Bearer ${tmdbKey}`;
  else url.searchParams.set("api_key", tmdbKey);
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`TMDB respondió ${res.status}${res.status === 401 ? " (clave no válida)" : ""}`);
  return res.json();
}

/** Busca películas y series. type: "movie" | "tv" | undefined (ambas) */
export async function search(query, { type, year } = {}) {
  let results = [];
  if (type === "movie") {
    results = (await call("/search/movie", { query, year })).results.map((r) => ({ ...r, media_type: "movie" }));
  } else if (type === "tv") {
    results = (await call("/search/tv", { query, first_air_date_year: year })).results.map((r) => ({ ...r, media_type: "tv" }));
  }
  if (!results.length) {
    results = (await call("/search/multi", { query })).results.filter((r) => r.media_type === "movie" || r.media_type === "tv");
  }
  return results.map((r) => ({
    id: r.id,
    mediaType: r.media_type,
    title: r.title || r.name,
    originalTitle: r.original_title || r.original_name,
    year: (r.release_date || r.first_air_date || "").slice(0, 4),
    poster: r.poster_path,
    overview: r.overview,
  }));
}

function providersFor(data) {
  const { region } = getSettings();
  const p = data?.["watch/providers"]?.results?.[region];
  if (!p) return { link: null, flatrate: [], free: [], ads: [], rent: [], buy: [] };
  const map = (arr) => (arr || []).map((x) => ({ name: x.provider_name, logo: x.logo_path }));
  return { link: p.link || null, flatrate: map(p.flatrate), free: map(p.free), ads: map(p.ads), rent: map(p.rent), buy: map(p.buy) };
}

/** Ficha completa normalizada para guardar en la lista */
export async function details(mediaType, id) {
  const append = "watch/providers,credits";
  const d = await call(`/${mediaType}/${id}`, { append_to_response: append });
  const common = {
    tmdbId: id,
    mediaType,
    type: mediaType === "movie" ? "pelicula" : "serie",
    title: d.title || d.name,
    originalTitle: d.original_title || d.original_name,
    year: (d.release_date || d.first_air_date || "").slice(0, 4),
    genres: (d.genres || []).map((g) => g.name),
    overview: d.overview || "",
    poster: d.poster_path || null,
    backdrop: d.backdrop_path || null,
    tmdbRating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
    cast: (d.credits?.cast || []).slice(0, 6).map((c) => c.name),
    providers: providersFor(d),
    providersUpdatedAt: new Date().toISOString(),
  };
  if (mediaType === "movie") {
    return { ...common, runtime: d.runtime || null, directors: (d.credits?.crew || []).filter((c) => c.job === "Director").map((c) => c.name) };
  }
  const seasons = (d.seasons || [])
    .filter((s) => s.season_number > 0)
    .map((s) => ({ number: s.season_number, name: s.name, episodes: s.episode_count, airDate: s.air_date }));
  return {
    ...common,
    status: d.status,
    inProduction: d.in_production,
    numberOfSeasons: d.number_of_seasons ?? seasons.length,
    numberOfEpisodes: d.number_of_episodes ?? seasons.reduce((a, s) => a + (s.episodes || 0), 0),
    seasons,
    creators: (d.created_by || []).map((c) => c.name),
    networks: (d.networks || []).map((n) => n.name),
  };
}

const norm = (s) =>
  (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Busca en TMDB lo que ha dicho la IA sin fiarse a ciegas del tipo ni del año
 * (a menudo confunde serie/película o falla el año en estrenos recientes).
 * Junta resultados de varias búsquedas y los ordena por parecido.
 */
export async function findBest({ title, original_title, year, type }) {
  const queries = [...new Set([title, original_title].filter(Boolean).map((q) => q.trim()))];
  const wanted = queries.map(norm);
  const seen = new Map();
  let order = 0;
  const add = (list) => {
    for (const r of list) {
      const k = r.mediaType + r.id;
      if (!seen.has(k)) seen.set(k, { ...r, order: order++ });
    }
  };
  for (const q of queries) {
    if (type && year) add(await search(q, { type, year }).catch(() => []));
    add(await search(q).catch(() => [])); // multi: películas y series, sin año
  }
  const y = parseInt(year, 10);
  const score = (r) => {
    let s = 0;
    const names = [norm(r.title), norm(r.originalTitle)];
    if (names.some((n) => wanted.includes(n))) s += 4;
    else if (names.some((n) => n && wanted.some((w) => w && (n.includes(w) || w.includes(n))))) s += 1;
    const ry = parseInt(r.year, 10);
    if (y && ry) s += ry === y ? 3 : Math.abs(ry - y) === 1 ? 2 : 0;
    else if (!ry) s -= 1; // fichas sin fecha suelen ser borradores
    if (type && r.mediaType === type) s += 1;
    return s;
  };
  return [...seen.values()].sort((a, b) => score(b) - score(a) || a.order - b.order);
}
