// Speicher auf dem Gerät. Nichts davon verlässt das Handy.
const dbp = new Promise((ok, no) => {
  const r = indexedDB.open('berlin-offline', 3);
  r.onupgradeneeded = () => { for (const s of ['packs', 'user', 'cards', 'food']) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
  r.onerror = () => no(r.error);
});
dbp.catch(() => {});
const tx = async (store, mode, fn) => { const db = await dbp; return new Promise((ok, no) => { const t = db.transaction(store, mode), q = fn(t.objectStore(store)); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); }); };
export const get = (s, k) => tx(s, 'readonly', o => o.get(k));
export const all = s => tx(s, 'readonly', o => o.getAll());
export const put = (s, k, v) => tx(s, 'readwrite', o => o.put(v, k));
export const del = (s, k) => tx(s, 'readwrite', o => o.delete(k));
export const clear = s => tx(s, 'readwrite', o => o.clear());
