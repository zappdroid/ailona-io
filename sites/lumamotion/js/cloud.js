// The signed-in person's private storage on the VPS: sign-in, background uploads, project sync.
import { S, on, emit, store, uid } from './core.js?v=202612301807';

const API = '/api/motion', have = new Set(), waiting = new Map();   // have: files fully on the server
export const me = { email: null };
export async function call(path, opt = {}) {
  let r; try { r = await fetch(API + path, { credentials: 'same-origin', ...opt }); } catch { throw Error("Can't reach the server. Check your connection."); }
  const j = (r.headers.get('content-type') || '').includes('json') ? await r.json() : null;
  if (r.status === 401 && !path.startsWith('/auth/')) { me.email = null; emit('signin'); }
  if (!r.ok || !j) { const e = Error(j?.error || (r.status === 413 ? 'That file is too big for the server' : "The server isn't answering right now")); e.status = r.status; e.data = j; throw e; }
  return j;
}
export const post = (p, b, method = 'POST') => call(p, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
export const start = email => post('/auth/start', { email });
export async function verify(ask, code) { const r = await post('/auth/verify', { ask, code }); me.email = r.email; pump(); pushSoon(); return r; }
export async function whoami() { const r = await call('/auth/me'); me.email = r.email; return r; }
export async function signOut() { await post('/auth/out', {}); me.email = null; emit('signin'); }

/* ---------- files ---------- */
export const fileUrl = id => `${API}/files/${id}`, isUp = id => have.has(id);
export const markUp = ids => ids.forEach(i => have.add(i));
let busy = null; export const uploading = { left: 0, p: 0, error: '' };
export function enqueue(m, blob) {
  if (have.has(m.id) || waiting.has(m.id)) return; let ok, no; const done = new Promise((a, b) => { ok = a; no = b; }); done.catch(() => { });
  waiting.set(m.id, { m, blob, ok, no, done, p: 0 }); uploading.left = waiting.size; emit('upload'); pump();
}
async function pump() {
  if (busy || !me.email) return; const w = waiting.values().next().value; if (!w) return; busy = w; let wait = 0;
  try {
    let { got, chunk } = await post('/files', { id: w.m.id, kind: w.m.kind, size: w.blob.size, ext: (w.m.ext || w.m.name.split('.').pop()).toLowerCase() }), tries = 0;
    while (got < w.blob.size) {
      if (w.stop) throw Object.assign(Error('stopped'), { fatal: true });
      try { got = (await call(`/files/${w.m.id}?offset=${got}`, { method: 'PUT', body: w.blob.slice(got, got + chunk) })).got; tries = 0; w.p = got / w.blob.size; uploading.p = w.p; w.on?.(w.p); emit('upload'); }
      catch (e) { if (e.status === 409 && e.data?.got != null) { got = e.data.got; continue; } if (e.status === 401 || (e.status && e.status < 500) || ++tries > 5) throw e; await new Promise(r => setTimeout(r, 1000 * tries)); }
    }
    have.add(w.m.id); waiting.delete(w.m.id); uploading.error = ''; w.ok(); 
  } catch (e) {
    const stop = e.fatal || (e.status && e.status !== 401 && e.status < 600 && e.status !== 502 && e.status !== 503 && e.status !== 504);
    if (stop) { waiting.delete(w.m.id); w.no(e); if (!e.fatal) { uploading.error = e.message; emit('toast', `${w.m.name} isn't saved on the server: ${e.message}`); } } else wait = 8000;
  }
  busy = null; uploading.left = waiting.size; emit('upload'); setTimeout(pump, wait);
}
export function cancelUpload(id) { const w = waiting.get(id); if (w) { w.stop = true; if (busy !== w) waiting.delete(id); } }
export async function ensure(m, blob, prog) {              // for exports: resolves once the file is on the server
  if (have.has(m.id)) return; if (!waiting.has(m.id)) { if (!blob) throw Error(`${m.name} is missing. Import it again or remove its clips.`); enqueue(m, blob); }
  const w = waiting.get(m.id); w.on = prog; await w.done;
}

/* ---------- projects ---------- */
let revs = {}; try { revs = JSON.parse(localStorage.lmRevs || '{}'); } catch { }
const keepRevs = () => { try { localStorage.lmRevs = JSON.stringify(revs); } catch { } };
let timer, pushing = false, again = false; export const sync = { state: '' };
const say = s => { sync.state = s; emit('sync'); };
export function pushSoon() { if (!me.email) return; clearTimeout(timer); timer = setTimeout(pushNow, 1800); }
export async function pushNow() {
  clearTimeout(timer); if (!me.email || (!S.p.media.length && !S.p.clips.length)) return; if (pushing) { again = true; return pushing; }
  pushing = (async () => {
    const p = JSON.parse(JSON.stringify(S.p)); say('Saving');
    try { revs[p.id] = (await post('/projects/' + p.id, { data: p, rev: revs[p.id] || 0 }, 'PUT')).rev; keepRevs(); say('Saved'); }
    catch (e) {
      if (e.status === 409 && S.p.id === p.id) {           // edited (or deleted) on another device: keep both versions
        delete revs[p.id]; S.p.id = uid() + uid(); S.p.name = (S.p.name + ' (copy)').slice(0, 80); keepRevs(); await store('projects', 'readwrite', s => { s.delete(p.id); return s.put(JSON.parse(JSON.stringify(S.p))); }).catch(() => { });
        emit('renamed'); emit('toast', 'This project was also changed on another device. Your version here is kept as a copy.'); again = true;
      } else say(e.status === 401 ? 'Sign in to save' : 'Offline: saved on this device');
    }
  })();
  await pushing; pushing = false; if (again) { again = false; pushSoon(); }
}
on('savedlocal', pushSoon); addEventListener('online', () => { pump(); pushSoon(); });

// one list from both places: the server's projects, plus any on this device that aren't there yet
export async function list(local) {
  const r = await call('/projects'), gone = new Set(r.gone), out = r.projects.map(p => ({ ...p, cloud: true })), by = new Map(out.map(p => [p.id, p]));
  for (const p of local) {
    if (gone.has(p.id)) { await store('projects', 'readwrite', s => s.delete(p.id)); for (const m of p.media) await store('files', 'readwrite', s => s.delete(m.id)); delete revs[p.id]; continue; }
    const c = by.get(p.id); if (!c) out.push({ id: p.id, name: p.name, clips: p.clips.length, saved: p.saved, here: p }); else if (revs[p.id] === c.rev) c.here = p;
  }
  keepRevs(); return { projects: out.sort((a, b) => b.saved - a.saved), used: r.used, quota: r.quota };
}
export async function open(x) {                            // newest version of a project
  if (x.cloud) { const r = await call('/projects/' + x.id); markUp(r.files); const mine = x.here && revs[x.id] === r.rev; revs[x.id] = r.rev; keepRevs(); return mine ? x.here : r.data; }
  delete revs[x.id]; return x.here;
}
export const allMedia = async () => (await call('/media')).media;
export async function remove(x) { if (x.cloud) await call('/projects/' + x.id, { method: 'DELETE' }); delete revs[x.id]; keepRevs(); }
