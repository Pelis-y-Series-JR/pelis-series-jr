// Almacenamiento local en el propio teléfono (IndexedDB).
// Cada título guardado es un objeto "item". Para añadir campos nuevos en el
// futuro basta con añadirlos al objeto: no hace falta migrar la base de datos.
const DB_NAME = "pelisjr";
const STORE = "items";

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const s = db.createObjectStore(STORE, { keyPath: "id" });
        s.createIndex("addedAt", "addedAt");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store)).then((r) => (result = r));
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
  });
}

const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

// Avisos de cambios (para sincronizar con GitHub)
const listeners = new Set();
export function onDbChange(fn) { listeners.add(fn); }
const changed = () => listeners.forEach((fn) => fn());

export const db = {
  /** Títulos visibles (sin los borrados) */
  async all() {
    const items = (await db.allRaw()).filter((i) => !i.deleted);
    return items.sort((a, b) => (b.addedAt || "").localeCompare(a.addedAt || ""));
  },
  /** Todo, incluidas las marcas de borrado (las usa la sincronización) */
  allRaw: () => tx("readonly", (s) => wrap(s.getAll())),
  get: (id) => tx("readonly", (s) => wrap(s.get(id))),
  async put(item) {
    const r = await tx("readwrite", (s) => wrap(s.put({ ...item, updatedAt: new Date().toISOString() })));
    changed();
    return r;
  },
  /** Guarda tal cual, sin cambiar la fecha (datos que llegan de la sincronización) */
  putRaw: (item) => tx("readwrite", (s) => wrap(s.put(item))),
  /** Borra dejando una marca, para que el borrado llegue a los demás dispositivos */
  async remove(id) {
    await tx("readwrite", (s) => wrap(s.put({ id, deleted: true, updatedAt: new Date().toISOString() })));
    changed();
  },
  async replaceAll(items) {
    await tx("readwrite", (s) => { s.clear(); items.forEach((i) => s.put(i)); });
    changed();
  },
};

export function newId() {
  return (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
}
