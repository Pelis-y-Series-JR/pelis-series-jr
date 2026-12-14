// Ajustes guardados solo en este teléfono (localStorage). Las claves nunca
// salen del dispositivo salvo hacia Google (Gemini) y TMDB.
const KEY = "pelisjr-settings";
const DEFAULTS = {
  geminiKey: "",
  tmdbKey: "",
  region: "ES",
  language: "es-ES",
  githubToken: "",
  githubRepo: "Pelis-y-Series-JR/pelis-series-datos",
  lastSync: "",
};

export function getSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s) {
  localStorage.setItem(KEY, JSON.stringify({ ...getSettings(), ...s }));
}
