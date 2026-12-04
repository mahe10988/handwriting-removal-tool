// Tiny IndexedDB wrapper. Everything stays on the phone.
const DB_NAME = 'worksheet-cleaner', VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('sheets')) db.createObjectStore('sheets', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('pages')) {
        const s = db.createObjectStore('pages', { keyPath: 'id' });
        s.createIndex('sheetId', 'sheetId');
      }
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Storage aborted (phone storage full?)'));
  }));
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const db = {
  allSheets: () => tx('sheets', 'readonly', s => req(s.getAll())),
  getSheet: (id) => tx('sheets', 'readonly', s => req(s.get(id))),
  putSheet: (sheet) => tx('sheets', 'readwrite', s => req(s.put(sheet))),
  deleteSheet: async (id) => {
    const sheet = await db.getSheet(id);
    if (sheet) await tx('pages', 'readwrite', s => { for (const p of sheet.pageIds) s.delete(p); });
    await tx('sheets', 'readwrite', s => req(s.delete(id)));
  },
  getPage: (id) => tx('pages', 'readonly', s => req(s.get(id))),
  putPage: (page) => tx('pages', 'readwrite', s => req(s.put(page))),
  deletePage: (id) => tx('pages', 'readwrite', s => req(s.delete(id))),
};
