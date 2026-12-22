let dbp;
const open = () => dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('taan', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('songs', { keyPath: 'id' }); r.result.createObjectStore('audio'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const tx = async (stores, mode, f) => { const db = await open(); return new Promise((ok, no) => { const t = db.transaction(stores, mode); const q = f(t); t.oncomplete = () => ok(q?.result); t.onerror = t.onabort = () => no(t.error); }); };
export const allSongs = async () => (await tx(['songs'], 'readonly', t => t.objectStore('songs').getAll())).sort((a, b) => b.created - a.created);
export const saveSong = (s, blob) => tx(['songs', 'audio'], 'readwrite', t => { if (blob) t.objectStore('audio').put(blob, s.id); return t.objectStore('songs').put(s); });
export const audioOf = id => tx(['audio'], 'readonly', t => t.objectStore('audio').get(id));
export const removeSong = id => tx(['songs', 'audio'], 'readwrite', t => { t.objectStore('audio').delete(id); return t.objectStore('songs').delete(id); });
export const pref = { get(k, d) { try { return JSON.parse(localStorage.getItem('taan.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { v == null ? localStorage.removeItem('taan.' + k) : localStorage.setItem('taan.' + k, JSON.stringify(v)); } catch {} } };
