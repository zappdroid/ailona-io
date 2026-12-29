// LumaMotion core: the project, undo, saving, timeline edits, and the rules for what shows at time t.
// services/motion-api/render.py follows the same rules for export: change both together.
export const uid = () => Math.random().toString(36).slice(2, 10);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const EPS = 0.0005;
export const SIZES = { '16:9': [1920, 1080], '9:16': [1080, 1920], '1:1': [1080, 1080], '4:5': [1080, 1350], '21:9': [2520, 1080] };

export const newProject = (name = 'Untitled video') => ({
  id: uid() + uid(), name, w: 1920, h: 1080, fps: 30, bg: '#000000', made: Date.now(), saved: Date.now(),
  tracks: [
    { id: 'v1', type: 'v', name: 'V1' }, { id: 'v2', type: 'v', name: 'V2' }, { id: 'v3', type: 'v', name: 'V3' },
    { id: 'a1', type: 'a', name: 'A1' }, { id: 'a2', type: 'a', name: 'Music', bed: true },
  ],
  clips: [], markers: [], media: [],
  captions: { show: true, cues: [], style: { font: 'Montserrat', weight: 900, size: 6, color: '#ffffff', hi: '#5ff6ec', bg: 'outline', y: 80, upper: false, words: 5, karaoke: true } },
});

export const S = { p: newProject(), t: 0, sel: new Set(), tool: 'select', snap: true, playing: false, px: 60, sx: 0, sy: 0, cueSel: null };
const subs = {};
export const on = (ev, f) => { (subs[ev] ||= []).push(f); };
export const emit = (ev, d) => (subs[ev] || []).forEach(f => f(d));

/* ---------- undo + saving ---------- */
let undo = [], redo = [], last = JSON.stringify(S.p);
let held = false;
export function hold(on) { held = on; if (!on) commit(); }   // several edits, one undo step
export function commit() {
  if (held) return;
  const now = JSON.stringify(S.p);
  if (now === last) return;
  undo.push(last); if (undo.length > 120) undo.shift();
  redo = []; last = now; emit('change'); saveSoon();
}
export const canUndo = () => undo.length > 0, canRedo = () => redo.length > 0;
function jump(from, to) {
  if (!from.length) return;
  to.push(last); last = from.pop();
  const media = S.p.media;                       // imported files stay in the bin whatever you undo
  S.p = JSON.parse(last);
  for (const m of media) if (!S.p.media.some(x => x.id === m.id)) S.p.media.push(m);
  S.sel = new Set([...S.sel].filter(id => S.p.clips.some(c => c.id === id))); S.cueSel = null;
  emit('change'); saveSoon();
}
export const doUndo = () => jump(undo, redo), doRedo = () => jump(redo, undo);
export const states = () => ({ list: [...undo, last, ...redo.slice().reverse()], at: undo.length });
export function goState(i) { while (undo.length > i) jump(undo, redo); while (undo.length < i && redo.length) jump(redo, undo); }
export function loadProject(p) {
  p.markers = (p.markers || []).map(m => typeof m === 'number' ? { t: m } : m);
  S.p = p; S.t = 0; S.sel.clear(); S.cueSel = null; S.sx = S.sy = 0; undo = []; redo = []; last = JSON.stringify(p); emit('load'); emit('change');
}

let dbp;
const db = () => dbp ||= new Promise((ok, no) => {
  const r = indexedDB.open('lumamotion', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('projects', { keyPath: 'id' }); r.result.createObjectStore('files'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
export async function store(name, mode, f) {
  const d = await db();
  return new Promise((ok, no) => { const tx = d.transaction(name, mode), r = f(tx.objectStore(name)); tx.oncomplete = () => ok(r && r.result); tx.onerror = tx.onabort = () => no(tx.error); });
}
let timer;
export function saveSoon() { clearTimeout(timer); emit('saving'); timer = setTimeout(saveNow, 600); }
export async function saveNow() {
  clearTimeout(timer);
  if (!S.p.media.length && !S.p.clips.length) return;
  S.p.saved = Date.now();
  try { await store('projects', 'readwrite', s => s.put(JSON.parse(JSON.stringify(S.p)))); emit('saved', true); } catch (e) { console.warn(e); emit('saved', false); }
  emit('savedlocal');
}
export const listProjects = async () => { try { return (await store('projects', 'readonly', s => s.getAll())).sort((a, b) => b.saved - a.saved); } catch { return []; } };
export async function deleteProject(p) {
  await store('projects', 'readwrite', s => s.delete(p.id));
  for (const m of p.media) await store('files', 'readwrite', s => s.delete(m.id));
}

/* ---------- clips ---------- */
export const RANGE = { x: [-5, 5, 0], y: [-5, 5, 0], scale: [0, 20, 1], rot: [-3600, 3600, 0], op: [0, 1, 1], vol: [0, 4, 1] };
export const NOCOLOR = { exposure: 0, contrast: 0, highlights: 0, shadows: 0, temp: 0, tint: 0, sat: 0, vibrance: 0, fade: 0, look: 'none', amount: 100 };
export const newClip = o => ({
  id: uid(), start: 0, dur: 3, in: 0, speed: 1, name: '', p: { x: 0, y: 0, scale: 1, rot: 0, op: 1, vol: 1 }, kf: {}, flip: false, crop: { l: 0, t: 0, r: 0, b: 0 },
  color: { ...NOCOLOR }, key: { on: false, color: '#00ff00', sim: .15, blend: .08 }, blend: 'normal', tin: null, tout: null, fi: 0, fo: 0, clean: false, ...o,
});
export const end = c => c.start + c.dur;
export const clip = id => S.p.clips.find(c => c.id === id);
export const track = id => S.p.tracks.find(t => t.id === id);
export const mediaOf = c => c.media && S.p.media.find(m => m.id === c.media);
export const onTrack = id => S.p.clips.filter(c => c.track === id).sort((a, b) => a.start - b.start);
export const total = () => Math.max(0, ...S.p.clips.map(end));
export const selected = () => S.p.clips.filter(c => S.sel.has(c.id));
export const locked = c => !!track(c.track)?.lock;
export const snapF = t => Math.round(t * S.p.fps) / S.p.fps;
const timed = c => c.kind === 'video' || c.kind === 'audio';
export const maxDur = c => { const m = mediaOf(c); return timed(c) && m ? (m.dur - c.in) / c.speed : Infinity; };

export function splitClip(c, t) {
  const a = t - c.start, min = 1 / S.p.fps;
  if (a < min - EPS || c.dur - a < min - EPS || locked(c)) return null;
  const b = JSON.parse(JSON.stringify(c)); b.id = uid();
  b.start = t; b.dur = c.dur - a; if (timed(c)) b.in = c.in + a * c.speed;
  for (const k in c.kf) {                          // both halves keep the same motion
    const v = kfval(c, k, a), ks = c.kf[k];
    b.kf[k] = [{ t: 0, v }, ...ks.filter(q => q.t > a + EPS).map(q => ({ t: q.t - a, v: q.v }))];
    c.kf[k] = [...ks.filter(q => q.t < a - EPS), { t: a, v }];
  }
  c.dur = a; b.tin = null; b.fi = 0; c.tout = null; c.fo = 0;
  S.p.clips.push(b); return b;
}
export function trimStart(c, d) {                   // d > 0 removes from the start
  c.start += d; c.dur -= d; if (timed(c)) c.in += d * c.speed;
  for (const k in c.kf) c.kf[k].forEach(q => q.t -= d);
}
// Premiere-style overwrite: whatever is under the dropped clips gives way
export function overwrite(clips) {
  const ids = new Set(clips.map(c => c.id));
  for (const n of clips) for (const c of S.p.clips.slice()) {
    if (ids.has(c.id) || c.track !== n.track || end(c) <= n.start + EPS || c.start >= end(n) - EPS) continue;
    if (c.start < n.start - EPS && end(c) > end(n) + EPS) { const b = splitClip(c, end(n)); splitClip(c, n.start); S.p.clips = S.p.clips.filter(x => !(x.track === n.track && !ids.has(x.id) && x !== b && Math.abs(x.start - n.start) < EPS)); }
    else if (c.start < n.start - EPS) c.dur = n.start - c.start;
    else if (end(c) > end(n) + EPS) trimStart(c, end(n) - c.start);
    else S.p.clips = S.p.clips.filter(x => x !== c);
  }
}
export function deleteClips(ids, ripple) {
  const gone = S.p.clips.filter(c => ids.has(c.id) && !locked(c)).sort((a, b) => b.start - a.start);
  S.p.clips = S.p.clips.filter(c => !gone.includes(c));
  if (ripple) for (const g of gone) for (const tr of S.p.tracks) {
    if (tr.lock || tr.bed && tr.id !== g.track) continue;
    const cl = onTrack(tr.id), i = cl.findIndex(c => c.start >= end(g) - EPS);
    if (i < 0) continue;
    const d = Math.min(g.dur, cl[i].start - (i ? end(cl[i - 1]) : 0));
    if (d > EPS) cl.slice(i).forEach(c => c.start -= d);
  }
  S.sel.clear();
}
// Cut a time range out of the whole edit and close the gap. Locked and music tracks stay as they are.
export function extract(a, b) {
  if (b - a < EPS) return;
  const free = new Set(S.p.tracks.filter(t => !t.lock && !t.bed).map(t => t.id));
  for (const c of S.p.clips.slice()) if (free.has(c.track)) { let r = c; if (c.start < a - EPS && end(c) > a + EPS) r = splitClip(c, a) || c; if (r.start < b - EPS && end(r) > b + EPS) splitClip(r, b); }
  S.p.clips = S.p.clips.filter(c => !(free.has(c.track) && c.start >= a - .01 && end(c) <= b + .01));
  for (const c of S.p.clips) if (free.has(c.track) && c.start >= b - .01) c.start = Math.max(0, c.start - (b - a));
  const mv = t => t <= a ? t : t >= b ? t - (b - a) : a, C = S.p.captions;
  for (const q of C.cues) { q.words = q.words.filter(w => (w.s + w.e) / 2 < a || (w.s + w.e) / 2 > b).map(w => ({ ...w, s: mv(w.s), e: mv(w.e) })); q.s = mv(q.s); q.e = mv(q.e); }
  C.cues = C.cues.filter(q => q.words.length && q.e - q.s > .02);
  S.p.markers = S.p.markers.map(m => ({ ...m, t: mv(m.t) }));
}
const freeTracks = () => new Set(S.p.tracks.filter(t => !t.lock && !t.bed).map(t => t.id));
// Lift: empty a time range but keep the gap
export function lift(a, b) {
  const free = freeTracks();
  for (const t of [a, b]) for (const c of S.p.clips.slice()) if (free.has(c.track) && c.start < t - EPS && end(c) > t + EPS) splitClip(c, t);
  S.p.clips = S.p.clips.filter(c => !(free.has(c.track) && c.start >= a - .01 && end(c) <= b + .01));
}
// Insert: open a gap at t and push everything after it along
export function openGap(t, d) {
  const free = freeTracks(), mv = x => x >= t - EPS ? x + d : x;
  for (const c of S.p.clips.slice()) if (free.has(c.track) && c.start < t - EPS && end(c) > t + EPS) splitClip(c, t);
  for (const c of S.p.clips) if (free.has(c.track)) c.start = mv(c.start);
  for (const q of S.p.captions.cues) { q.s = mv(q.s); q.e = mv(q.e); q.words.forEach(w => { w.s = mv(w.s); w.e = mv(w.e); }); } S.p.markers = S.p.markers.map(m => ({ ...m, t: mv(m.t) }));
}
export const marks = () => { const a = S.p.mi ?? 0, b = S.p.mo ?? total(); return (S.p.mi != null || S.p.mo != null) && b > a ? [a, b] : null; };
export const trackGain = c => (track(c.track)?.vol ?? 1) * (S.p.mvol ?? 1);
export function setSpeed(c, sp) { const src = c.dur * c.speed, k = c.speed / sp; c.speed = sp; c.dur = src / sp; for (const q in c.kf) c.kf[q].forEach(x => x.t *= k); }

/* ---------- keyframes ---------- */
export function kfval(c, k, lt) {
  const ks = c.kf[k];
  if (!ks || !ks.length) return c.p[k];
  if (lt <= ks[0].t) return ks[0].v;
  for (let i = 1; i < ks.length; i++) if (lt < ks[i].t) {
    const u = (lt - ks[i - 1].t) / Math.max(1e-6, ks[i].t - ks[i - 1].t);
    return ks[i - 1].v + (ks[i].v - ks[i - 1].v) * u * u * (3 - 2 * u);
  }
  return ks[ks.length - 1].v;
}
const near = () => .5 / S.p.fps;
export const keyAt = (c, k, lt) => (c.kf[k] || []).find(q => Math.abs(q.t - lt) < near());
export function setVal(c, k, v, lt) {
  v = clamp(v, RANGE[k][0], RANGE[k][1]);
  if (!c.kf[k]?.length) { c.p[k] = v; return; }
  const q = keyAt(c, k, lt); if (q) q.v = v; else { c.kf[k].push({ t: lt, v }); c.kf[k].sort((a, b) => a.t - b.t); }
}
export function toggleKey(c, k, lt) {
  const q = keyAt(c, k, lt);
  if (q) { c.kf[k] = c.kf[k].filter(x => x !== q); if (!c.kf[k].length) { delete c.kf[k]; c.p[k] = q.v; } }
  else { const v = kfval(c, k, lt); (c.kf[k] ||= []).push({ t: lt, v }); c.kf[k].sort((a, b) => a.t - b.t); }
}

/* ---------- what shows at time t ---------- */
export const ease = u => u * u * (3 - 2 * u);
export function extension(cl, i) { const n = cl[i + 1]; return n && n.tin && Math.abs(n.start - end(cl[i])) < .02 ? n.tin.dur : 0; }
export function layersAt(t) {
  const out = [];
  for (const tr of S.p.tracks) {
    if (tr.type !== 'v' || tr.hide) continue;
    const cl = onTrack(tr.id).filter(c => !c.off);
    cl.forEach((c, i) => {
      const ext = extension(cl, i);
      if (t < c.start - 1e-6 || t >= end(c) + ext - 1e-6) return;
      const lt = t - c.start, L = { c, lt, wipe: null, before: 0, after: 0 };
      for (const k of ['x', 'y', 'scale', 'rot', 'op']) L[k] = kfval(c, k, lt);
      const fx = [];
      if (c.tin && lt < c.tin.dur) fx.push([c.tin.type, lt / c.tin.dur, 1]);
      if (c.tout && !ext && c.dur - lt < c.tout.dur) fx.push([c.tout.type, Math.max(0, (c.dur - lt) / c.tout.dur), -1]);
      for (const [k, u, d] of fx) {
        if (k === 'dissolve') L.op *= u;
        else if (k === 'dip') { if (d === 1) { L.before = Math.min(1, 2 * u); L.op *= Math.max(0, 2 * u - 1); } else L.after = 1 - u; }
        else if (k === 'wipe') L.wipe = u;
        else if (k === 'slide') L.x += d * (1 - ease(u));
        else if (k === 'zoom') { L.scale *= .6 + .4 * ease(u); L.op *= u; }
      }
      out.push(L);
    });
  }
  return out;
}
export const gainAt = (c, lt) => c.off || lt < 0 || lt > c.dur ? 0 : trackGain(c) * kfval(c, 'vol', lt) * (c.fi ? Math.min(1, lt / c.fi) : 1) * (c.fo ? clamp((c.dur - lt) / c.fo, 0, 1) : 1);
export const srcTime = (c, lt) => c.in + lt * c.speed;

/* ---------- colour ---------- */
export const LOOKS = {
  none: ['None'], cinema: ['Teal & orange', { contrast: 14, sat: 8 }, (r, g, b, l) => [r + .07 * l - .02, g, b + .07 * (1 - l) - .03 * l]],
  golden: ['Golden hour', { temp: 28, contrast: 6, exposure: 6 }], cold: ['Nordic', { temp: -26, sat: -14, contrast: 10 }],
  film: ['Faded film', { fade: 26, contrast: 8, sat: -12, temp: 8 }], noir: ['Noir', { sat: -100, contrast: 34 }], mono: ['Soft mono', { sat: -100, fade: 14 }],
  vivid: ['Vivid', { vibrance: 45, contrast: 12, sat: 8 }], dusk: ['Dusk', { exposure: -10, tint: 14, contrast: 12 }, (r, g, b, l) => [r + .03, g - .01, b + .06 * (1 - l)]],
  bleach: ['Bleach bypass', { sat: -48, contrast: 30 }],
};
function grade(c, [r, g, b]) {
  const e = 2 ** (c.exposure / 50); r *= e; g *= e; b *= e;
  r *= 1 + c.temp / 400; b *= 1 - c.temp / 400; g *= 1 - c.tint / 500;
  const k = 1 + c.contrast / 100; r = (r - .5) * k + .5; g = (g - .5) * k + .5; b = (b - .5) * k + .5;
  let l = clamp(.2126 * r + .7152 * g + .0722 * b, 0, 1);
  const add = c.highlights / 250 * l * l + c.shadows / 250 * (1 - l) * (1 - l); r += add; g += add; b += add;
  l = .2126 * r + .7152 * g + .0722 * b;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), s = (1 + c.sat / 100) * (1 + c.vibrance / 100 * (1 - clamp(mx - mn, 0, 1)));
  r = l + (r - l) * s; g = l + (g - l) * s; b = l + (b - l) * s;
  const f = c.fade / 250; return [r * (1 - f) + f, g * (1 - f) + f, b * (1 - f) + f];
}
function sample(cube, n, r, g, b) {
  const f = v => { v = clamp(v, 0, 1) * (n - 1); const i = Math.min(n - 2, Math.floor(v)); return [i, v - i]; }, [i, u] = f(r), [j, v] = f(g), [k, w] = f(b), o = [0, 0, 0];
  for (let q = 0; q < 8; q++) { const a = q & 1, d = q >> 1 & 1, e = q >> 2, W = (a ? u : 1 - u) * (d ? v : 1 - v) * (e ? w : 1 - w), p = ((i + a) + (j + d) * n + (k + e) * n * n) * 3; for (let z = 0; z < 3; z++) o[z] += cube[p + z] * W; }
  return o;
}
export const luts = {};                              // imported .cube files: media id -> {size, data}
export const colorKey = c => { const q = c.color; return Object.keys(NOCOLOR).every(k => k === 'amount' || q[k] === NOCOLOR[k]) && !q.lut ? '' : JSON.stringify(q) + (q.lut && luts[q.lut] ? '+' : ''); };
const cubes = new Map();
export function cubeFor(c) {
  const key = colorKey(c); if (!key) return null;
  if (cubes.has(key)) return cubes.get(key);
  const n = 33, out = new Float32Array(n ** 3 * 3), q = c.color, look = LOOKS[q.look] || LOOKS.none, a = q.amount / 100, L = q.lut && luts[q.lut];
  let p = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    let v = grade(q, [r / (n - 1), g / (n - 1), b / (n - 1)]);
    if (look[1] || L) {
      let w = look[1] ? grade({ ...NOCOLOR, ...look[1] }, v) : v;
      if (look[2]) w = look[2](...w, clamp(.2126 * w[0] + .7152 * w[1] + .0722 * w[2], 0, 1));
      if (L) w = sample(L.data, L.size, ...w);
      v = v.map((x, i) => x + (w[i] - x) * a);
    }
    out[p++] = clamp(v[0], 0, 1); out[p++] = clamp(v[1], 0, 1); out[p++] = clamp(v[2], 0, 1);
  }
  if (cubes.size > 60) cubes.delete(cubes.keys().next().value);
  cubes.set(key, out); return out;
}

/* ---------- captions ---------- */
export function cuesFromWords(words, per) {
  const cues = []; let q = null;
  for (const w of words) {
    const gap = q && w.s - q.e > .6, stop = q && /[.!?…]$/.test(q.words[q.words.length - 1].w);
    if (!q || q.words.length >= per || gap || stop) { q = { id: uid(), s: w.s, e: w.e, words: [] }; cues.push(q); }
    q.words.push({ w: w.w, s: w.s, e: w.e }); q.e = w.e;
  }
  cues.forEach((c, i) => { const n = cues[i + 1]; c.e = Math.min(c.e + .25, n ? Math.max(c.e, n.s) : Infinity); if (n && c.e > n.s) c.e = n.s; });
  return cues.filter(c => c.e > c.s);
}
export const cueText = q => q.words.map(w => w.w).join(' ');
export function setCueText(q, text) {
  const ws = text.trim().split(/\s+/).filter(Boolean), old = q.words;
  if (ws.length === old.length) { ws.forEach((w, i) => old[i].w = w); return; }
  const n = ws.reduce((a, w) => a + w.length + 1, 0); let t = q.s;
  q.words = ws.map(w => { const d = (q.e - q.s) * (w.length + 1) / n, o = { w, s: t, e: t + d }; t += d; return o; });
}
const stamp = (t, sep) => { const ms = Math.round(t * 1000), p = (v, n = 2) => String(v).padStart(n, '0'); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`; };
export const toSRT = () => S.p.captions.cues.map((q, i) => `${i + 1}\n${stamp(q.s, ',')} --> ${stamp(q.e, ',')}\n${cueText(q)}\n`).join('\n');
export function parseSRT(txt) {
  const T = s => { const m = s.match(/(?:(\d+):)?(\d+):(\d+)[,.](\d+)/); return m ? (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3] + +('0.' + m[4]) : 0; };
  return txt.replace(/\r/g, '').split(/\n\n+/).map(b => { const L = b.split('\n'), i = L.findIndex(l => l.includes('-->')); if (i < 0) return null; const [a, e] = L[i].split('-->'); const q = { id: uid(), s: T(a), e: T(e), words: [] }; setCueText(q, L.slice(i + 1).join(' ').replace(/<[^>]+>/g, '')); return q.words.length && q.e > q.s ? q : null; }).filter(Boolean);
}
export const fmt = (t, fps = S.p.fps) => { const f = Math.round(t * fps), s = Math.floor(f / fps), p = v => String(v).padStart(2, '0'); return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(f % fps)}`; };
