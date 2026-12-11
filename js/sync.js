// Sincronización de la lista con un repositorio PRIVADO de GitHub.
// Se guarda un único archivo JSON (lista.json). Cada dispositivo une su lista
// con la de GitHub: por cada título gana la versión modificada más reciente.
// Las capturas no se suben (se quedan en cada teléfono) para que ocupe poco.
import { db } from "./db.js";
import { getSettings, saveSettings } from "./settings.js";

const FILE = "lista.json";
const LOCAL_ONLY = ["screenshot", "sourceUri"];

const b64encode = (str) => {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const b64decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), (c) => c.charCodeAt(0)));

export function syncConfigured() {
  const s = getSettings();
  return !!(s.githubToken && s.githubRepo);
}

async function gh(path, opts = {}) {
  const { githubToken, githubRepo } = getSettings();
  const res = await fetch(`https://api.github.com/repos/${githubRepo}/contents/${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${githubToken}`,
      "X-GitHub-Api-Version": "2022-11-28",
      Accept: opts.accept || "application/vnd.github+json",
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
    },
    cache: "no-store",
  });
  return res;
}

function explain(status) {
  if (status === 401) return "El token de GitHub no es válido o ha caducado";
  if (status === 403) return "El token no tiene permiso de escritura en el repositorio";
  if (status === 404) return "No encuentro el repositorio (revisa el nombre y que el token tenga acceso)";
  return `GitHub respondió ${status}`;
}

async function readRemote() {
  const res = await gh(FILE);
  if (res.status === 404) {
    // ¿Existe el repositorio? Si no, el problema es otro
    const repo = await fetch(`https://api.github.com/repos/${getSettings().githubRepo}`, {
      headers: { Authorization: `Bearer ${getSettings().githubToken}` },
    });
    if (!repo.ok) throw new Error(explain(repo.status));
    return { sha: null, items: [] };
  }
  if (!res.ok) throw new Error(explain(res.status));
  const meta = await res.json();
  let text;
  if (meta.content && meta.encoding === "base64") {
    text = b64decode(meta.content);
  } else {
    const raw = await gh(FILE, { accept: "application/vnd.github.raw+json" });
    if (!raw.ok) throw new Error(explain(raw.status));
    text = await raw.text();
  }
  const data = JSON.parse(text || "{}");
  return { sha: meta.sha, items: Array.isArray(data.items) ? data.items : [] };
}

const newer = (a, b) => (a.updatedAt || "") > (b.updatedAt || "");
const strip = (it) => { const c = { ...it }; LOCAL_ONLY.forEach((k) => delete c[k]); return c; };
const syncable = (it) => it.deleted || it.status === "ok";

let running = null;

/** Sincroniza. Devuelve {added, updated, removed, total}. */
export function syncNow() {
  if (!syncConfigured()) return Promise.resolve(null);
  if (running) return running;
  running = doSync().finally(() => (running = null));
  return running;
}

async function doSync() {
  for (let attempt = 0; attempt < 3; attempt++) {
    const remote = await readRemote();
    const local = await db.allRaw();
    const localById = new Map(local.map((i) => [i.id, i]));
    const merged = new Map();
    let added = 0, updated = 0, removed = 0;

    // 1) Lo que viene de GitHub y es más nuevo se guarda aquí
    for (const r of remote.items) {
      const l = localById.get(r.id);
      if (!l || newer(r, l)) {
        const keep = l ? Object.fromEntries(LOCAL_ONLY.filter((k) => l[k] !== undefined).map((k) => [k, l[k]])) : {};
        await db.putRaw({ ...r, ...keep });
        if (r.deleted && l && !l.deleted) removed++;
        else if (!r.deleted) l ? updated++ : added++;
        merged.set(r.id, r);
      } else {
        merged.set(r.id, strip(l));
      }
    }
    // 2) Lo que solo está aquí se sube
    for (const l of local) if (!merged.has(l.id) && syncable(l)) merged.set(l.id, strip(l));

    const items = [...merged.values()].filter(syncable);
    const remoteJson = JSON.stringify(remote.items.map((i) => [i.id, i.updatedAt]).sort());
    const mergedJson = JSON.stringify(items.map((i) => [i.id, i.updatedAt]).sort());
    if (remoteJson !== mergedJson) {
      const body = JSON.stringify({ app: "pelisjr", version: 1, updatedAt: new Date().toISOString(), items }, null, 1);
      const res = await gh(FILE, {
        method: "PUT",
        body: JSON.stringify({ message: `Lista actualizada (${items.filter((i) => !i.deleted).length} títulos)`, content: b64encode(body), ...(remote.sha ? { sha: remote.sha } : {}) }),
      });
      if (res.status === 409 || res.status === 422) continue; // otro dispositivo escribió a la vez: reintentar
      if (!res.ok) throw new Error(explain(res.status));
    }
    saveSettings({ lastSync: new Date().toISOString() });
    return { added, updated, removed, total: items.filter((i) => !i.deleted).length };
  }
  throw new Error("No se ha podido sincronizar (conflicto). Inténtalo de nuevo.");
}
