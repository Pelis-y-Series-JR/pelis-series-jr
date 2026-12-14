import { db, newId, onDbChange } from "./db.js";
import { syncNow, syncConfigured } from "./sync.js";
import { getSettings, saveSettings } from "./settings.js";
import { prepareImage, identifyFromImage, QuotaError } from "./identify.js";
import { search, details, IMG } from "./tmdb.js";
import { isNative, takePendingImage, onPendingImage, deleteFromGallery, getWatcher, setWatcher, testPrompt, openAppSettings, requestBatteryUnrestricted } from "./native.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const filters = { text: "", type: "", genre: "", seen: "", liked: "", platform: "" };
let items = [];

// ---------- utilidades ----------
function toast(msg, ms = 3000) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  t.scrollTop = 0;
  // Mensajes largos: más tiempo para leerlos (aprox. 60 ms por carácter)
  ms = Math.max(ms, Math.min(msg.length * 60, 20000));
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), ms);
  t.onclick = () => { clearTimeout(toast._t); t.hidden = true; };
}
const poster = (p, size = "w342") => (p ? IMG + size + p : "icons/icon-192.png");
const typeLabel = (t) => (t === "serie" ? "Serie" : t === "pelicula" ? "Película" : "¿?");
const allPlatforms = (it) => {
  const p = it.providers || {};
  return [...(p.flatrate || []), ...(p.free || []), ...(p.ads || [])].map((x) => x.name);
};
function thumbFromDataUrl(dataUrl, max = 480) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = img.width * s; c.height = img.height * s;
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.7));
    };
    img.src = dataUrl;
  });
}

// ---------- lista ----------
async function refresh() {
  items = await db.all();
  render();
}

function matches(it) {
  const f = filters;
  if (f.type && it.type !== f.type) return false;
  if (f.genre && !(it.genres || []).includes(f.genre)) return false;
  if (f.seen === "si" && !it.personal?.seen) return false;
  if (f.seen === "no" && it.personal?.seen) return false;
  if (f.liked === "si" && it.personal?.liked !== true) return false;
  if (f.liked === "no" && it.personal?.liked !== false) return false;
  if (f.liked === "sin" && it.personal?.liked != null) return false;
  if (f.platform && !allPlatforms(it).includes(f.platform)) return false;
  if (f.text) {
    const hay = [it.title, it.originalTitle, ...(it.genres || []), ...(it.cast || [])].join(" ").toLowerCase();
    if (!hay.includes(f.text.toLowerCase())) return false;
  }
  return true;
}

function fillSelect(sel, values, firstLabel) {
  const cur = sel.value;
  sel.innerHTML = `<option value="">${firstLabel}</option>` + values.map((v) => `<option>${esc(v)}</option>`).join("");
  sel.value = values.includes(cur) ? cur : "";
}

function render() {
  const genres = [...new Set(items.flatMap((i) => i.genres || []))].sort((a, b) => a.localeCompare(b, "es"));
  const platforms = [...new Set(items.flatMap(allPlatforms))].sort((a, b) => a.localeCompare(b, "es"));
  fillSelect($("#f-genre"), genres, "Todos los géneros");
  fillSelect($("#f-platform"), platforms, "Todas las plataformas");

  const shown = items.filter(matches);
  $("#empty").hidden = items.length > 0;
  $("#count").textContent = items.length ? `${shown.length} de ${items.length} títulos` : "";
  $("#list").innerHTML = shown.map(card).join("");
  const s = getSettings();
  $("#setup-warning").hidden = !!(s.geminiKey && s.tmdbKey);
}

function card(it) {
  if (it.status === "identificando") {
    return `<article class="card pending" data-id="${it.id}"><img src="${it.screenshot}" alt=""><div class="info"><div class="spinner"></div><div class="t">Identificando…</div></div></article>`;
  }
  if (it.status === "error") {
    return `<article class="card pending" data-id="${it.id}"><img src="${it.screenshot || "icons/icon-192.png"}" alt=""><div class="info"><div class="t error">No identificado</div><div class="s">Toca para elegirlo a mano</div></div></article>`;
  }
  const p = it.personal || {};
  const liked = p.liked === true ? "👍" : p.liked === false ? "👎" : "";
  const extra = it.type === "serie" && it.numberOfSeasons ? ` · ${it.numberOfSeasons} temp.` : "";
  return `<article class="card" data-id="${it.id}">
    <div class="badges"><span class="badge">${typeLabel(it.type)}</span><span class="badge">${p.seen ? "✅ Vista" : "⏳"} ${liked}</span></div>
    <img loading="lazy" src="${poster(it.poster)}" alt="">
    <div class="info"><div class="t">${esc(it.title)}</div><div class="s">${esc(it.year)}${extra} · ${esc((it.genres || []).slice(0, 2).join(", "))}</div></div>
  </article>`;
}

// ---------- preguntas Sí / No ----------
function ask(title, text, yes = "Sí", no = "No") {
  const d = $("#ask");
  d.innerHTML = `<div class="sheet"><h2>${esc(title)}</h2>${text ? `<p class="muted">${esc(text)}</p>` : ""}
    <div class="row end"><button class="btn ghost" data-a="no">${esc(no)}</button><button class="btn primary" data-a="yes">${esc(yes)}</button></div></div>`;
  return new Promise((resolve) => {
    d.onclick = (e) => { const a = e.target.closest("[data-a]")?.dataset.a; if (a) { d.close(); resolve(a === "yes"); } };
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}

/** Tras guardar un título que vino de una captura de la galería, ofrece borrarla. */
async function offerDeleteScreenshot(item) {
  if (!isNative || !item.sourceUri) return;
  const yes = await ask("¿Borrar la captura de la galería?", `«${item.title}» ya está guardada en tu lista.`, "Sí, borrar", "No, dejarla");
  if (yes) {
    try {
      const r = await deleteFromGallery(item.sourceUri);
      toast(r.deleted ? "🗑️ Captura borrada de la galería" : "La captura no se ha borrado");
    } catch (e) { toast("⚠️ " + e.message, 5000); }
  }
  delete item.sourceUri;
  await db.put(item);
}

// ---------- añadir desde captura ----------
async function addFromFile(file, opts = {}) {
  const s = getSettings();
  if (!s.tmdbKey) { openSettings(); toast("Primero pon tu clave de TMDB"); return; }
  const image = await prepareImage(file);
  const item = {
    id: newId(),
    addedAt: new Date().toISOString(),
    status: "identificando",
    screenshot: await thumbFromDataUrl(image.dataUrl),
    personal: { liked: null, seen: false, notes: "" },
  };
  if (opts.sourceUri) item.sourceUri = opts.sourceUri;
  if (!s.geminiKey) {
    // Sin IA: se guarda la captura y se busca el título a mano
    Object.assign(item, { status: "error", error: "Sin clave de Gemini: búscalo a mano." });
    await db.put(item);
    await refresh();
    offerManualSearch(item, "");
    return;
  }
  await db.put(item);
  await refresh();
  let guess = "";
  try {
    const idf = await identifyFromImage(image);
    item.identification = idf;
    if (!idf.found) throw new Error(idf.reason || "No se ha reconocido el título");
    guess = idf.title || "";
    const type = idf.type === "tv" ? "tv" : idf.type === "movie" ? "movie" : undefined;
    let results = await search(idf.title, { type, year: idf.year });
    if (!results.length && idf.original_title) results = await search(idf.original_title, { type, year: idf.year });
    if (!results.length && idf.original_title) results = await search(idf.original_title, { type });
    if (!results.length) throw new Error(`Gemini cree que es «${idf.title}», pero no aparece en TMDB`);
    Object.assign(item, await details(results[0].mediaType, results[0].id), { status: "ok" });
    await db.put(item);
    await refresh();
    toast(`✅ ${item.title} (${typeLabel(item.type)})`);
    await offerDeleteScreenshot(item);
  } catch (e) {
    console.error(e);
    item.status = "error";
    item.error = e.message;
    await db.put(item);
    await refresh();
    toast((e instanceof QuotaError ? "⏳ " : "⚠️ ") + e.message, 6000);
    offerManualSearch(item, guess);
  }
}

/** Si la IA no lo ha conseguido, abre directamente la búsqueda por título. */
function offerManualSearch(item, query) {
  if ($("#picker").open || $("#detail").open || $("#settings").open || $("#ask").open) return;
  openPicker(item, query, true);
}

async function addFromQuery(q) {
  if (!getSettings().tmdbKey) { openSettings(); toast("Primero pon tu clave de TMDB"); return; }
  const item = { id: newId(), addedAt: new Date().toISOString(), status: "error", personal: { liked: null, seen: false, notes: "" } };
  openPicker(item, q, true);
}

// ---------- ficha ----------
function providersHtml(p) {
  if (!p) return "";
  const row = (label, arr) =>
    arr?.length ? `<div><div class="muted">${label}</div><div class="prov-row">${arr.map((x) => `<span class="prov">${x.logo ? `<img src="${IMG}w92${x.logo}" alt="">` : ""}${esc(x.name)}</span>`).join("")}</div></div>` : "";
  const html = row("Incluida en suscripción", p.flatrate) + row("Gratis", p.free) + row("Gratis con anuncios", p.ads) + row("Alquiler", p.rent) + row("Compra", p.buy);
  return html || `<p class="muted">No está disponible en ninguna plataforma en ${esc(getSettings().region)} ahora mismo.</p>`;
}

function detailHtml(it) {
  const p = it.personal || {};
  if (it.status !== "ok") {
    return `<div class="sheet">
      ${it.screenshot ? `<img class="shot" src="${it.screenshot}" alt="">` : ""}
      <h2>${it.status === "identificando" ? "Identificando…" : "No identificado"}</h2>
      ${it.error ? `<p class="error">${esc(it.error)}</p>` : ""}
      ${it.identification?.reason ? `<p class="muted">${esc(it.identification.reason)}</p>` : ""}
      <div class="row"><button class="btn primary" data-act="pick">🔎 Buscar el título a mano</button></div>
      <div class="row end"><button class="btn ghost" data-act="delete">🗑️ Eliminar</button><button class="btn" data-act="close">Cerrar</button></div>
    </div>`;
  }
  const seasons = it.type === "serie" && it.seasons?.length
    ? `<div class="section-title">Temporadas (${it.numberOfSeasons}) · ${it.numberOfEpisodes} capítulos</div>
       <table><tr><th>Temporada</th><th>Capítulos</th><th>Estreno</th></tr>
       ${it.seasons.map((s) => `<tr><td>${s.number}</td><td>${s.episodes ?? "?"}</td><td>${esc((s.airDate || "").slice(0, 4))}</td></tr>`).join("")}</table>
       <p class="muted">${it.inProduction ? "Serie todavía en emisión" : "Serie finalizada"}${it.networks?.length ? " · " + esc(it.networks.join(", ")) : ""}</p>`
    : it.runtime ? `<p class="muted">Duración: ${it.runtime} min${it.directors?.length ? ` · Dirección: ${esc(it.directors.join(", "))}` : ""}</p>` : "";
  return `<div class="sheet">
    <div class="hero">
      <img src="${poster(it.poster)}" alt="">
      <div>
        <h2>${esc(it.title)}</h2>
        ${it.originalTitle && it.originalTitle !== it.title ? `<div class="muted">${esc(it.originalTitle)}</div>` : ""}
        <div class="tags"><span class="tag type">${typeLabel(it.type)}</span>${it.year ? `<span class="tag">${esc(it.year)}</span>` : ""}${it.tmdbRating ? `<span class="tag">⭐ ${it.tmdbRating}</span>` : ""}</div>
        <div class="tags">${(it.genres || []).map((g) => `<span class="tag">${esc(g)}</span>`).join("")}</div>
      </div>
    </div>
    <div class="section-title">Mi valoración</div>
    <div class="toggle-group">
      <button class="toggle good ${p.liked === true ? "on" : ""}" data-act="like">👍 Me gusta</button>
      <button class="toggle bad ${p.liked === false ? "on" : ""}" data-act="dislike">👎 No me gusta</button>
    </div>
    <div class="toggle-group">
      <button class="toggle good ${p.seen ? "on" : ""}" data-act="seen">✅ Vista</button>
      <button class="toggle neutral ${!p.seen ? "on" : ""}" data-act="unseen">⏳ No vista</button>
    </div>
    <textarea id="notes" rows="2" placeholder="Mis notas…">${esc(p.notes)}</textarea>

    <div class="section-title">Dónde verla (${esc(getSettings().region)})</div>
    <div class="providers">${providersHtml(it.providers)}</div>
    ${it.providers?.link ? `<a class="muted" href="${esc(it.providers.link)}" target="_blank" rel="noopener">Ver todas las opciones (JustWatch/TMDB)</a>` : ""}

    <div class="section-title">De qué va</div>
    <p>${esc(it.overview) || '<span class="muted">Sin sinopsis en español.</span>'}</p>
    ${it.cast?.length ? `<p class="muted">Reparto: ${esc(it.cast.join(", "))}</p>` : ""}
    ${seasons}

    ${it.screenshot ? `<div class="section-title">Mi captura</div><img class="shot" src="${it.screenshot}" alt="">` : ""}
    ${it.identification?.reason ? `<p class="muted">🤖 ${esc(it.identification.reason)}</p>` : ""}

    <div class="row">
      <button class="btn small" data-act="pick">🔄 No es este</button>
      <button class="btn small" data-act="refresh">♻️ Actualizar datos</button>
      <button class="btn small ghost" data-act="delete">🗑️ Eliminar</button>
    </div>
    <div class="row end"><button class="btn primary" data-act="close">Cerrar</button></div>
  </div>`;
}

let current = null;
async function openDetail(id) {
  current = await db.get(id);
  if (!current) return;
  const d = $("#detail");
  d.innerHTML = detailHtml(current);
  if (!d.open) d.showModal();
  d.scrollTop = 0;
}

async function saveNotes() {
  const n = $("#notes");
  if (current && n && n.value !== (current.personal?.notes || "")) {
    current.personal = { ...current.personal, notes: n.value };
    await db.put(current);
  }
}

$("#detail").addEventListener("click", async (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (!act || !current) return;
  const p = (current.personal ||= { liked: null, seen: false, notes: "" });
  await saveNotes();
  switch (act) {
    case "like": p.liked = p.liked === true ? null : true; break;
    case "dislike": p.liked = p.liked === false ? null : false; break;
    case "seen": p.seen = true; break;
    case "unseen": p.seen = false; break;
    case "close": $("#detail").close(); return;
    case "delete":
      if (confirm(`¿Eliminar «${current.title || "este elemento"}» de tu lista?`)) {
        await db.remove(current.id); $("#detail").close(); await refresh();
      }
      return;
    case "pick": openPicker(current, current.identification?.title || current.title || ""); return;
    case "refresh":
      try {
        Object.assign(current, await details(current.mediaType, current.tmdbId));
        toast("Datos actualizados");
      } catch (err) { toast("⚠️ " + err.message); }
      break;
  }
  await db.put(current);
  await openDetail(current.id);
  refresh();
});
$("#detail").addEventListener("close", async () => { await saveNotes(); refresh(); });

// ---------- elegir título a mano ----------
function openPicker(item, query, isNew = false) {
  const d = $("#picker");
  d.innerHTML = `<div class="sheet">
    <h2>Elegir título</h2>
    ${item.screenshot && item.status !== "ok" ? `<img class="shot" src="${item.screenshot}" alt="" style="max-height:30vh;object-fit:contain">` : ""}
    <div class="add-row"><input id="pk-q" type="search" value="${esc(query)}" placeholder="Título"><button class="btn" id="pk-go">Buscar</button></div>
    <div class="pick-list" id="pk-list"></div>
    <div class="row end"><button class="btn ghost" id="pk-close">Cancelar</button></div>
  </div>`;
  const run = async () => {
    const q = $("#pk-q").value.trim();
    if (!q) return;
    $("#pk-list").innerHTML = `<div class="spinner"></div>`;
    try {
      const res = await search(q);
      $("#pk-list").innerHTML = res.length
        ? res.slice(0, 12).map((r) => `<button class="pick" data-mt="${r.mediaType}" data-id="${r.id}"><img src="${poster(r.poster, "w92")}" alt=""><span><b>${esc(r.title)}</b> <span class="muted">(${esc(r.year || "?")})</span><br><small>${r.mediaType === "tv" ? "Serie" : "Película"}${r.originalTitle !== r.title ? " · " + esc(r.originalTitle) : ""}</small></span></button>`).join("")
        : `<p class="muted">Sin resultados.</p>`;
    } catch (e) { $("#pk-list").innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  };
  d.onclick = async (e) => {
    if (e.target.id === "pk-close") return d.close();
    if (e.target.id === "pk-go") return run();
    const b = e.target.closest(".pick");
    if (!b) return;
    try {
      Object.assign(item, await details(b.dataset.mt, Number(b.dataset.id)), { status: "ok", error: null });
      await db.put(item);
      d.close();
      await refresh();
      openDetail(item.id);
      toast(isNew ? `Añadido: ${item.title}` : `Cambiado a: ${item.title}`);
      await offerDeleteScreenshot(item);
    } catch (err) { toast("⚠️ " + err.message); }
  };
  $("#pk-q").onkeydown = (e) => { if (e.key === "Enter") run(); };
  if (!d.open) d.showModal();
  if (query) run();
  else $("#pk-q").focus();
}

// ---------- ajustes ----------
function openSettings() {
  const s = getSettings();
  $("#s-gemini").value = s.geminiKey;
  $("#s-tmdb").value = s.tmdbKey;
  $("#s-region").value = s.region;
  $("#s-gh-token").value = s.githubToken;
  $("#s-gh-repo").value = s.githubRepo;
  showSyncStatus();
  $("#native-settings").hidden = !isNative;
  if (isNative) renderWatchStatus();
  $("#settings").showModal();
}
$("#settings").addEventListener("close", () => {
  if ($("#settings").returnValue !== "save") return;
  saveSettings({
    geminiKey: $("#s-gemini").value.trim(),
    tmdbKey: $("#s-tmdb").value.trim(),
    region: $("#s-region").value,
    githubToken: $("#s-gh-token").value.trim(),
    githubRepo: $("#s-gh-repo").value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, ""),
  });
  toast("Ajustes guardados");
  render();
  runSync(true);
});
$("#btn-settings").onclick = openSettings;
$("#link-settings").onclick = (e) => { e.preventDefault(); openSettings(); };

$("#btn-export").onclick = async () => {
  const blob = new Blob([JSON.stringify({ app: "pelisjr", version: 1, exportedAt: new Date().toISOString(), items: await db.all() }, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `pelis-series-jr-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
};
$("#import-input").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data.items)) throw new Error("Archivo no válido");
    if (!confirm(`Esto sustituirá tu lista por ${data.items.length} títulos de la copia. ¿Seguir?`)) return;
    await db.replaceAll(data.items);
    await refresh();
    toast("Copia importada");
  } catch (err) { toast("⚠️ " + err.message); }
  e.target.value = "";
};

// ---------- sincronización con GitHub ----------
function showSyncStatus(msg) {
  const s = getSettings();
  $("#sync-status").textContent = msg || (!syncConfigured() ? "Sin configurar" : s.lastSync ? `Última: ${new Date(s.lastSync).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}` : "Aún no sincronizada");
}

async function runSync(verbose = false) {
  if (!syncConfigured()) return;
  try {
    const r = await syncNow();
    if (!r) return;
    if (r.added || r.updated || r.removed) await refresh();
    if (verbose || r.added || r.removed) toast(`☁️ Sincronizado: ${r.total} títulos${r.added ? ` · ${r.added} nuevos` : ""}${r.removed ? ` · ${r.removed} borrados` : ""}`);
    showSyncStatus();
  } catch (e) {
    showSyncStatus("⚠️ " + e.message);
    if (verbose) toast("⚠️ " + e.message, 6000);
  }
}

let syncTimer;
onDbChange(() => { clearTimeout(syncTimer); syncTimer = setTimeout(() => runSync(false), 3000); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) runSync(false); });
$("#btn-sync").onclick = async () => {
  // Guarda primero lo escrito en los campos
  saveSettings({ githubToken: $("#s-gh-token").value.trim(), githubRepo: $("#s-gh-repo").value.trim() });
  showSyncStatus("Sincronizando…");
  await runSync(true);
};

// ---------- eventos principales ----------
$("#file-input").onchange = (e) => {
  [...e.target.files].forEach(addFromFile);
  e.target.value = "";
};
$("#btn-manual").onclick = () => { const q = $("#manual-query").value.trim(); if (q) { addFromQuery(q); $("#manual-query").value = ""; } };
$("#manual-query").onkeydown = (e) => { if (e.key === "Enter") $("#btn-manual").click(); };
$("#list").onclick = (e) => { const c = e.target.closest(".card"); if (c) openDetail(c.dataset.id); };
$("#f-text").oninput = (e) => { filters.text = e.target.value; render(); };
$("#f-type").onclick = (e) => {
  const b = e.target.closest(".chip"); if (!b) return;
  filters.type = b.dataset.v;
  document.querySelectorAll("#f-type .chip").forEach((c) => c.classList.toggle("on", c === b));
  render();
};
for (const k of ["genre", "seen", "liked", "platform"]) $("#f-" + k).onchange = (e) => { filters[k] = e.target.value; render(); };

// Imágenes compartidas desde Android (menú Compartir)
async function consumeShared() {
  if (!new URLSearchParams(location.search).has("shared")) return;
  history.replaceState(null, "", location.pathname);
  const cache = await caches.open("pelisjr-shared");
  for (const req of await cache.keys()) {
    const blob = await (await cache.match(req)).blob();
    await cache.delete(req);
    addFromFile(blob);
  }
}

// App Android: capturas que llegan desde el aviso o desde "Compartir"
async function consumeNativePending() {
  try {
    const p = await takePendingImage();
    if (p) addFromFile(p.blob, { sourceUri: p.uri });
  } catch (e) { toast("⚠️ " + e.message, 5000); }
}

async function nativeFirstRun() {
  const w = await getWatcher();
  if (w.asked) {
    if (!w.enabled || !w.photoPermission || !w.notifications) {
      if (await ask("El aviso de capturas no está funcionando", "Falta activar algo. ¿Lo revisamos ahora en Ajustes?", "Revisar", "Ahora no")) openSettings();
    }
    return;
  }
  if (await ask("¿Te aviso cuando hagas una captura?", "Cada vez que hagas una captura de pantalla te preguntaré si quieres añadirla a PelisJR. Android te pedirá permiso para ver tus fotos y enviarte avisos.")) {
    const r = await setWatcher(true);
    toast(r.enabled ? "✅ Aviso de capturas activado. Haz una captura para probarlo." : "⚠️ " + (r.reason || "No se ha podido activar"), 6000);
    if (!r.enabled) openSettings();
  } else {
    await setWatcher(false);
  }
}

async function renderWatchStatus() {
  const w = await getWatcher();
  $("#s-watch").checked = !!w.enabled;
  const line = (ok, okText, badText) => `<li>${ok ? "✅" : "❌"} ${ok ? okText : badText}</li>`;
  $("#watch-status").innerHTML =
    line(w.enabled, "Aviso activado", "Aviso desactivado: marca la casilla de arriba") +
    line(w.photoPermission, "Permiso de fotos", w.partialPhotos ? "Fotos solo seleccionadas: pon «Permitir todo» en Permisos de Android" : "Falta el permiso de fotos: Permisos de Android → Fotos y vídeos → Permitir todo") +
    line(w.notifications, "Notificaciones permitidas", "Notificaciones bloqueadas: Permisos de Android → Notificaciones") +
    line(w.running, "Vigilando capturas ahora mismo", "No está vigilando todavía") +
    line(w.batteryUnrestricted, "Sin ahorro de batería", "El ahorro de batería puede pararlo: pulsa «Quitar ahorro de batería»") +
    (w.lastEvent ? `<li class="muted">ℹ️ ${esc(w.lastEvent)}</li>` : "") +
    `<li class="muted">${esc(w.maker || "")} · Android API ${esc(w.android || "?")}</li>`;
}

$("#s-watch").onchange = async (e) => {
  const r = await setWatcher(e.target.checked);
  e.target.checked = !!r.enabled;
  if (r.reason) toast("⚠️ " + r.reason, 6000);
  if (r.needsSettings) openAppSettings();
  renderWatchStatus();
};
$("#btn-test-prompt").onclick = async () => { await testPrompt(); toast("Si no ves la notificación arriba, las notificaciones están bloqueadas", 4000); };
$("#btn-app-settings").onclick = () => openAppSettings();
$("#btn-battery").onclick = () => requestBatteryUnrestricted();
document.addEventListener("visibilitychange", () => { if (isNative && !document.hidden && $("#settings").open) renderWatchStatus(); });

// Elementos que se quedaron a medias (p. ej. si se cerró la app)
async function recoverStuck() {
  for (const it of items) {
    if (it.status === "identificando" && Date.now() - new Date(it.addedAt).getTime() > 3 * 60 * 1000) {
      it.status = "error"; it.error = "Se interrumpió la identificación. Búscalo a mano.";
      await db.put(it);
    }
  }
}

if ("serviceWorker" in navigator && !isNative) navigator.serviceWorker.register("sw.js");
await refresh();
await recoverStuck();
await refresh();
runSync(false);
if (isNative) {
  onPendingImage(consumeNativePending);
  await consumeNativePending();
  nativeFirstRun();
} else {
  consumeShared();
}
