/* Lumaroom storage: everything stays in this browser (IndexedDB).
   photos = catalog records · files = originals · previews = 2048 px copies · thumbs = edited thumbnails · kv = settings */
let dbp;
function open() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('lumapixroom', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('photos', { keyPath: 'id' }); for (const s of ['files', 'previews', 'thumbs', 'kv']) d.createObjectStore(s); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function run(stores, mode, fn) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction(stores, mode); let out;
    const r = fn(t); if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new DOMException('aborted', 'AbortError'));
  });
}
export const all = store => run([store], 'readonly', t => t.objectStore(store).getAll());
export const get = (store, k) => run([store], 'readonly', t => t.objectStore(store).get(k));
export const put = (store, v, k) => run([store], 'readwrite', t => { store === 'photos' ? t.objectStore(store).put(v) : t.objectStore(store).put(v, k); });
export const putMany = list => run(['photos'], 'readwrite', t => { list.forEach(p => t.objectStore('photos').put(p)); });
export const del = pairs => run(['photos', 'files', 'previews', 'thumbs'], 'readwrite', t => { pairs.forEach(([s, k]) => t.objectStore(s).delete(k)); });
/* one photo and its images land together or not at all */
export const addPhoto = (p, file, preview, thumb, orig, small) => run(['photos', 'files', 'previews', 'thumbs'], 'readwrite', t => {
  t.objectStore('photos').put(p); t.objectStore('files').put(file, p.src); if (small) t.objectStore('previews').put(small, p.src + ':r'); if (orig) t.objectStore('files').put(orig, p.src + ':o'); t.objectStore('previews').put(preview, p.src); t.objectStore('thumbs').put(thumb, p.id);
});
