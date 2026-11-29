/* store.js — 모든 데이터는 이 브라우저 안(IndexedDB, 안 되면 localStorage)에만 저장됩니다. */

const DB_NAME = 'second-brain';
const DB_VER = 1;
const LS_KEY = 'second-brain:items';
const LS_META = 'second-brain:meta';

let dbp = null;

function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('no-idb'));
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('idb-failed'));
  });
  return dbp;
}

function tx(store, mode) {
  return openDB().then(db => db.transaction(store, mode).objectStore(store));
}

const wrap = req => new Promise((res, rej) => {
  req.onsuccess = () => res(req.result);
  req.onerror = () => rej(req.error);
});

export const store = {
  async ready() { try { await openDB(); return true; } catch { return false; } },

  async all() {
    try {
      const s = await tx('items', 'readonly');
      return (await wrap(s.getAll())) || [];
    } catch {
      try { return JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch { return []; }
    }
  },

  async put(items) {
    const list = Array.isArray(items) ? items : [items];
    try {
      const db = await openDB();
      await new Promise((res, rej) => {
        const t = db.transaction('items', 'readwrite');
        const s = t.objectStore('items');
        list.forEach(it => s.put(it));
        t.oncomplete = res; t.onerror = () => rej(t.error);
      });
    } catch {
      const cur = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
      const m = new Map(cur.map(i => [i.id, i]));
      list.forEach(it => m.set(it.id, it));
      localStorage.setItem(LS_KEY, JSON.stringify([...m.values()]));
    }
  },

  async remove(id) {
    try {
      const s = await tx('items', 'readwrite');
      await wrap(s.delete(id));
    } catch {
      const cur = JSON.parse(localStorage.getItem(LS_KEY) || '[]').filter(i => i.id !== id);
      localStorage.setItem(LS_KEY, JSON.stringify(cur));
    }
  },

  async clear() {
    try {
      const db = await openDB();
      await new Promise((res, rej) => {
        const t = db.transaction(['items', 'meta'], 'readwrite');
        t.objectStore('items').clear();
        t.objectStore('meta').clear();
        t.oncomplete = res; t.onerror = () => rej(t.error);
      });
    } catch {
      localStorage.removeItem(LS_KEY); localStorage.removeItem(LS_META);
    }
  },

  async getMeta(k) {
    try {
      const s = await tx('meta', 'readonly');
      return await wrap(s.get(k));
    } catch {
      try { return JSON.parse(localStorage.getItem(LS_META) || '{}')[k]; } catch { return undefined; }
    }
  },

  async setMeta(k, v) {
    try {
      const s = await tx('meta', 'readwrite');
      await wrap(s.put(v, k));
    } catch {
      const m = JSON.parse(localStorage.getItem(LS_META) || '{}');
      m[k] = v; localStorage.setItem(LS_META, JSON.stringify(m));
    }
  }
};
