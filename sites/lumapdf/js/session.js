// Keeps the open document in IndexedDB so a refresh or a closed tab doesn't lose work.
// Everything stays on this device.
const DB = 'lumapdf', STORE = 'session', KEY = 'current';

function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode); const s = t.objectStore(STORE);
    const out = fn(s); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error);
  });
}
export async function saveSession(S) {
  const data = {
    savedAt: Date.now(), name: S.name, doc: JSON.parse(JSON.stringify(S.doc)), formWidgets: S.formWidgets,
    sources: [...S.sources.values()].map(s => ({ id: s.id, name: s.name, bytes: s.bytes, primary: s.primary, ocrPages: [...(s.ocrPages || [])] })),
    assets: [...S.assets.values()].map(a => ({ id: a.id, mime: a.mime, bytes: a.bytes, w: a.w, h: a.h })),
  };
  try { await tx('readwrite', s => s.put(data, KEY)); return true; } catch (e) { console.warn('session save failed', e); return false; }
}
export async function loadSession() { try { return await tx('readonly', s => s.get(KEY)); } catch { return null; } }
export async function clearSession() { try { await tx('readwrite', s => s.delete(KEY)); } catch {} }
