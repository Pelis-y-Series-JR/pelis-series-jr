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

export const db = {
  async all() {
    const items = await tx("readonly", (s) => wrap(s.getAll()));
    return items.sort((a, b) => (b.addedAt || "").localeCompare(a.addedAt || ""));
  },
  get: (id) => tx("readonly", (s) => wrap(s.get(id))),
  put: (item) => tx("readwrite", (s) => wrap(s.put({ ...item, updatedAt: new Date().toISOString() }))),
  remove: (id) => tx("readwrite", (s) => wrap(s.delete(id))),
  async replaceAll(items) {
    return tx("readwrite", (s) => { s.clear(); items.forEach((i) => s.put(i)); });
  },
};

export function newId() {
  return (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);
}
