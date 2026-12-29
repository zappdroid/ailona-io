// The timeline: one canvas with its own hit testing. Mouse, touch and pinch.
import { S, on, emit, commit, clip, end, track, onTrack, selected, locked, total, snapF, clamp, splitClip, trimStart, overwrite, maxDur, setSpeed, marks, mediaOf, cueText, fmt, EPS } from './core.js?v=202612291245';
import { files } from './media.js?v=202612291245';
import { seek, refresh } from './engine.js?v=202612291245';

let cv, g, W = 0, H = 0, dpr = 1, C = {}, drag = null, hover = null, snapLine = null, ghost = null;
const RULER = 26, CAP = 26, coarse = matchMedia('(pointer: coarse)').matches;
export let HEAD = 92;
const VH = coarse ? 54 : 50, AH = coarse ? 46 : 42, GAP = 3;
const X = t => HEAD + t * S.px - S.sx, T = x => (x - HEAD + S.sx) / S.px;

export function rows() {
  const v = S.p.tracks.filter(t => t.type === 'v').reverse(), a = S.p.tracks.filter(t => t.type === 'a'), out = []; let y = RULER + 4 - S.sy;
  if (S.p.captions.cues.length) { out.push({ cap: true, y, h: CAP }); y += CAP + GAP; }
  for (const t of v) { out.push({ t, y, h: VH }); y += VH + GAP; }
  y += 4; for (const t of a) { out.push({ t, y, h: AH }); y += AH + GAP; }
  out.bottom = y + S.sy; return out;
}
const rowAt = y => y < RULER ? null : rows().find(r => y >= r.y && y < r.y + r.h + GAP);

export function initTimeline(canvas) {
  cv = canvas; g = cv.getContext('2d');
  new ResizeObserver(size).observe(cv.parentElement); size();
  cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', wheel, { passive: false }); cv.addEventListener('dblclick', e => { const h = hit(e); if (h?.cue) emit('cue', h.cue); else if (h?.c) emit('inspect'); });
  cv.addEventListener('contextmenu', e => { const h = hit(e); if (!h?.c) return; e.preventDefault(); if (!S.sel.has(h.c.id)) { S.sel = new Set([h.c.id]); emit('select'); } emit('menu', { x: e.clientX, y: e.clientY }); });
  for (const ev of ['change', 'time', 'draw', 'select', 'load', 'tool']) on(ev, paint);
  document.fonts.ready.then(theme); theme();
}
export function theme() { const s = getComputedStyle(document.documentElement); for (const k of ['text', 'muted', 'line', 'line2', 'accent', 'tl', 'row', 'rowa', 'head']) C[k] = s.getPropertyValue('--' + k).trim(); paint(); }
function size() { const b = cv.parentElement.getBoundingClientRect(); dpr = Math.min(3, devicePixelRatio || 1); W = b.width; H = b.height; HEAD = W < 600 ? 62 : 104; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px'; paint(); }
export function follow() { const x = X(S.t); if (S.playing && x > W - 40) S.sx += x - HEAD - 40; if (!S.playing && !drag && (x < HEAD || x > W)) S.sx = Math.max(0, S.t * S.px - (W - HEAD) / 2); }
export function zoom(px, ax = X(S.t)) { if (ax < HEAD || ax > W) ax = HEAD + (W - HEAD) / 2; const t = T(ax); S.px = clamp(px, 1.5, 600); S.sx = Math.max(0, t * S.px - (ax - HEAD)); emit('zoom'); paint(); }
export function fitAll() { S.sx = 0; S.px = clamp((W - HEAD - 40) / Math.max(1, total()), 1.5, 200); emit('zoom'); paint(); }
function bounds() { S.sx = clamp(S.sx, 0, Math.max(0, total() * S.px - (W - HEAD) * .4)); const R = rows(); S.sy = clamp(S.sy, 0, Math.max(0, R.bottom - H + 14)); }

/* ---------- drawing ---------- */
let queued = false;
export function paint() { if (queued || !g) return; queued = true; requestAnimationFrame(() => { queued = false; draw(); }); }
const COL = { video: '#2f7f8a', image: '#5a6bb5', text: '#a8577e', color: '#6d6f7c', adjust: '#8a6fc0', audio: '#2f8a5f' };
function draw() {
  if (!W || !H) return;
  bounds(); follow(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = C.tl; g.fillRect(0, 0, W, H); g.font = '500 11px "Space Grotesk", system-ui'; g.textBaseline = 'middle';
  const R = rows();
  g.save(); g.beginPath(); g.rect(0, RULER, W, H - RULER); g.clip();
  for (const r of R) { g.fillStyle = r.t?.type === 'a' ? C.rowa : C.row; g.fillRect(HEAD, r.y, W, r.h); if (ghost?.track === r.t?.id && r.t) { g.fillStyle = 'rgba(95,246,236,.10)'; g.fillRect(HEAD, r.y, W, r.h); } }
  g.save(); g.beginPath(); g.rect(HEAD, RULER, W, H); g.clip();
  for (const r of R) {
    if (r.cap) { for (const q of S.p.captions.cues) { const a = X(q.s), b = X(q.e); if (b < HEAD || a > W) continue; box(a, r.y, Math.max(2, b - a - 1), r.h, S.cueSel === q.id ? '#d9a441' : '#8b6b2c', S.cueSel === q.id); label(cueText(q), a, r.y + r.h / 2, b - a); } continue; }
    g.globalAlpha = r.t.hide || r.t.lock ? .45 : 1;
    const cl = onTrack(r.t.id); cl.filter(c => !drag?.ids?.has(c.id)).concat(cl.filter(c => drag?.ids?.has(c.id))).forEach(c => drawClip(c, r));
    g.globalAlpha = 1;
  }
  if (ghost) { const r = R.find(r => r.t?.id === ghost.track); if (r) { g.strokeStyle = C.accent; g.setLineDash([4, 3]); g.strokeRect(X(ghost.start), r.y + 1, ghost.dur * S.px, r.h - 2); g.setLineDash([]); } }
  if (drag?.kind === 'marquee' && drag.x1 != null) { g.fillStyle = 'rgba(95,246,236,.12)'; g.strokeStyle = C.accent; const b = [Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0)]; g.fillRect(...b); g.strokeRect(...b); }
  if (snapLine != null) { g.fillStyle = '#ffd166'; g.fillRect(X(snapLine) - .5, RULER, 1, H); }
  if (S.tool === 'razor' && hover && hover.y > RULER) { g.fillStyle = '#ff8a68'; g.fillRect(hover.x, RULER, 1, H); }
  g.restore();
  for (const r of R) header(r);
  g.restore(); ruler();
  const x = X(S.t); if (x >= HEAD - 1) { g.fillStyle = '#ff8a68'; g.fillRect(x - .75, 12, 1.5, H); g.beginPath(); g.moveTo(x - 7, 4); g.lineTo(x + 7, 4); g.lineTo(x + 7, 12); g.lineTo(x, 20); g.lineTo(x - 7, 12); g.fill(); }
  const all = total() * S.px, view = W - HEAD; if (all > view * .7) { const k = view / (all + view * .4); g.fillStyle = C.line2; g.beginPath(); g.roundRect(HEAD + S.sx * k, H - 6, Math.max(24, view * k), 4, 2); g.fill(); }
}
function box(x, y, w, h, fill, sel) { g.fillStyle = fill; g.beginPath(); g.roundRect(x, y + 1, w, h - 2, Math.min(5, w / 2)); g.fill(); if (sel) { g.strokeStyle = C.accent; g.lineWidth = 2; g.stroke(); g.lineWidth = 1; } }
function label(s, x, y, w) { if (w < 24) return; g.save(); g.beginPath(); g.rect(x, y - 9, w - 4, 18); g.clip(); g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(s, Math.max(x, HEAD) + 6, y); g.restore(); }
function drawClip(c, r) {
  if (c.off) { g.save(); g.globalAlpha *= .32; const o = c.off; c.off = false; drawClip(c, r); c.off = o; g.restore(); return; }
  const a = X(c.start), w = c.dur * S.px, sel = S.sel.has(c.id); if (a + w < HEAD || a > W) return;
  const ww = Math.max(2, w - 1), f = files[c.media], m = mediaOf(c); box(a, r.y, ww, r.h, COL[c.kind], false);
  g.save(); g.beginPath(); g.roundRect(a, r.y + 1, ww, r.h - 2, Math.min(5, ww / 2)); g.clip();
  const x0 = Math.max(a, HEAD), x1 = Math.min(a + w, W), top = r.y + 15, hh = r.h - 16;
  if (c.kind === 'video' && f?.thumbs) {
    const th = f.thumbs, sound = f.peaks && r.h > 40 ? 12 : 0, ih = hh - sound, iw = th.w * ih / th.h;
    for (let x = a + Math.floor((x0 - a) / iw) * iw; x < x1; x += iw) { const t = c.in + (x - a + iw / 2) / S.px * c.speed, i = clamp(Math.floor(t / th.step), 0, th.n - 1); if (i < th.ready) g.drawImage(th.cv, i * th.w, 0, th.w, th.h, x, top, iw + .5, ih); }
  } else if (c.kind === 'image' && f?.img) { const iw = f.img.naturalWidth / f.img.naturalHeight * hh; for (let x = a + Math.floor((x0 - a) / iw) * iw; x < x1; x += iw + 1) g.drawImage(f.img, x, top, iw, hh); }
  else if (c.kind === 'color') { g.fillStyle = c.fill; g.fillRect(x0, top, x1 - x0, hh); }
  if (f?.peaks && (c.kind === 'audio' || c.kind === 'video')) {
    const base = r.y + r.h - 2, h = c.kind === 'audio' ? hh - 2 : 11; if (c.kind === 'video') { g.fillStyle = '#123a40'; g.fillRect(x0, base - 11, x1 - x0, 13); }
    g.fillStyle = c.kind === 'audio' ? 'rgba(200,255,225,.75)' : 'rgba(150,240,240,.8)';
    for (let x = x0; x < x1; x += 2) { const i = Math.floor((c.in + (x - a) / S.px * c.speed) * 100), n = Math.max(1, Math.ceil(2 / S.px * c.speed * 100)); let p = 0; for (let j = i; j < i + n; j++) if (f.peaks[j] > p) p = f.peaks[j]; const v = Math.sqrt(p / 255) * h; g.fillRect(x, base - v, 1.4, v); }
  }
  g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(a, r.y, w, 15);
  const tag = (c.speed !== 1 ? ` ${+c.speed.toFixed(2)}×` : ''); label((c.kind === 'text' ? c.text.text.replace(/\n/g, ' ') : c.name || m?.name || c.kind) + tag, a, r.y + 8, w);
  g.fillStyle = 'rgba(255,255,255,.35)';
  if (c.tin) { g.beginPath(); g.moveTo(a, r.y); g.lineTo(a + c.tin.dur * S.px, r.y); g.lineTo(a, r.y + r.h); g.fill(); }
  if (c.tout) { g.beginPath(); g.moveTo(a + w, r.y); g.lineTo(a + w - c.tout.dur * S.px, r.y); g.lineTo(a + w, r.y + r.h); g.fill(); }
  if (sel) for (const k in c.kf) for (const q of c.kf[k]) { const x = a + q.t * S.px, y = r.y + r.h - 7; g.fillStyle = '#ffd166'; g.beginPath(); g.moveTo(x, y - 4); g.lineTo(x + 4, y); g.lineTo(x, y + 4); g.lineTo(x - 4, y); g.fill(); }
  if (c.media && !f) { g.fillStyle = 'rgba(180,40,40,.7)'; g.fillRect(a, top, w, hh); label('File missing', a, top + hh / 2, w); }
  g.restore();
  if (sel) { g.strokeStyle = C.accent; g.lineWidth = 2; g.beginPath(); g.roundRect(a + 1, r.y + 1, Math.max(2, ww - 2), r.h - 2, 5); g.stroke(); g.lineWidth = 1; g.fillStyle = C.accent; if (w > 26) { g.fillRect(a + 3, r.y + r.h / 2 - 7, 2.5, 14); g.fillRect(a + ww - 5.5, r.y + r.h / 2 - 7, 2.5, 14); } }
}
function header(r) {
  g.fillStyle = C.head; g.fillRect(0, r.y, HEAD - 3, r.h); g.fillStyle = C.text; g.textAlign = 'left'; g.font = '600 11px "Space Grotesk", system-ui';
  if (r.cap) { g.fillText(HEAD < 80 ? 'CC' : 'Captions', 8, r.y + r.h / 2); return; }
  const t = r.t, small = HEAD < 80; g.save(); g.beginPath(); g.rect(0, r.y, HEAD - 4, r.h); g.clip(); g.fillText(small ? t.name.slice(0, 5) : t.name, 8, small ? r.y + 13 : r.y + r.h / 2); g.restore();
  const y = small ? r.y + r.h - 14 : r.y + r.h / 2, bx = small ? [14, 40] : [64, 86];
  icon(t.type === 'v' ? 'eye' : 'spk', bx[0], y, t.type === 'v' ? t.hide : t.mute); icon('lock', bx[1], y, !t.lock, t.lock);
}
function icon(k, x, y, off, hot) {
  g.save(); g.translate(x, y); g.strokeStyle = hot ? '#ffd166' : off ? C.muted : C.text; g.globalAlpha = off ? .5 : 1; g.lineWidth = 1.4; g.beginPath();
  if (k === 'eye') { g.moveTo(-7, 0); g.quadraticCurveTo(0, -8, 7, 0); g.quadraticCurveTo(0, 8, -7, 0); g.moveTo(2, 0); g.arc(0, 0, 2, 0, 7); }
  else if (k === 'spk') { g.moveTo(-6, -2); g.lineTo(-3, -2); g.lineTo(1, -5); g.lineTo(1, 5); g.lineTo(-3, 2); g.lineTo(-6, 2); g.closePath(); if (!off) { g.moveTo(4, -3); g.quadraticCurveTo(7, 0, 4, 3); } }
  else { g.rect(-4.5, -1, 9, 7); g.moveTo(-2.5, -1); g.lineTo(-2.5, -3); g.arc(0, -3, 2.5, Math.PI, hot ? 0 : -.9); if (hot) g.lineTo(2.5, -1); }
  g.stroke(); if (off && k !== 'lock') { g.beginPath(); g.moveTo(-6, 6); g.lineTo(6, -6); g.stroke(); } g.restore();
}
function ruler() {
  g.fillStyle = C.head; g.fillRect(0, 0, W, RULER); g.fillStyle = C.line2; g.fillRect(0, RULER - 1, W, 1);
  const f = S.p.fps, step = [1 / f, 5 / f, 10 / f, .5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find(s => s * S.px > 76) || 1200;
  g.save(); g.beginPath(); g.rect(HEAD, 0, W, RULER); g.clip(); g.font = '400 10px "Space Grotesk", system-ui'; g.textAlign = 'left';
  for (let i = Math.max(0, Math.floor(T(HEAD) / step)); X(i * step) < W; i++) { const x = X(i * step); g.fillStyle = C.muted; g.fillRect(x, 14, 1, 12); g.fillText(step < 1 ? fmt(i * step).slice(3) : fmt(i * step).slice(i * step >= 3600 ? 0 : 3, 8), x + 4, 11); g.fillStyle = C.line2; for (let k = 1; k < 5; k++) g.fillRect(x + k * step * S.px / 5, 20, 1, 6); }
  if (S.cache) { g.fillStyle = '#3fcf8e'; g.fillRect(X(S.cache.a), RULER - 4, (S.cache.b - S.cache.a) * S.px, 3); }
  const mk = marks(); if (mk) { g.fillStyle = 'rgba(95,246,236,.22)'; g.fillRect(X(mk[0]), 0, (mk[1] - mk[0]) * S.px, RULER); g.fillStyle = C.accent; if (S.p.mi != null) g.fillRect(X(mk[0]), 0, 2, RULER); if (S.p.mo != null) g.fillRect(X(mk[1]) - 2, 0, 2, RULER); }
  for (const m of S.p.markers) { const x = X(m.t); g.fillStyle = m.color || '#7bd88f'; if (m.dur) { g.globalAlpha = .4; g.fillRect(x, 14, m.dur * S.px, 6); g.globalAlpha = 1; } if (m.name && S.px > 8) g.fillText(m.name.slice(0, 24), x + 7, 19); g.beginPath(); g.moveTo(x - 4, 14); g.lineTo(x + 4, 14); g.lineTo(x + 4, 20); g.lineTo(x, 25); g.lineTo(x - 4, 20); g.fill(); } g.restore();
}

/* ---------- pointer ---------- */
const pos = e => { const b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
function hit(e) {
  const p = pos(e), r = rowAt(p.y); if (!r || p.x < HEAD) return null; const t = T(p.x), edge = e.pointerType === 'touch' ? 16 : 7;
  if (r.cap) { const q = S.p.captions.cues.find(q => t >= q.s && t < q.e); return q ? { cue: q } : null; }
  const near = onTrack(r.t.id).filter(c => p.x >= X(c.start) - (S.sel.has(c.id) ? edge / 2 : 0) && p.x <= X(end(c)) + (S.sel.has(c.id) ? edge / 2 : 0)), c = near.find(c => S.sel.has(c.id)) || near[near.length - 1];
  if (!c) return { r }; const w = c.dur * S.px, z = Math.min(edge, w / 4);
  return { r, c, edge: e.pointerType === 'touch' && !S.sel.has(c.id) ? null : p.x < X(c.start) + z ? 'l' : p.x > X(end(c)) - z ? 'r' : null };
}
const pts = new Map(); let pinch = null;
function down(e) {
  if (e.button === 2) return; cv.setPointerCapture(e.pointerId); const p = pos(e); pts.set(e.pointerId, p); document.activeElement?.blur?.();
  if (pts.size === 2) { cancel(); const [a, b] = [...pts.values()]; pinch = { d: Math.max(20, Math.abs(a.x - b.x)), px: S.px }; return; }
  const touch = e.pointerType === 'touch';
  if (p.x < HEAD) { const r = rowAt(p.y); if (r?.t) { const lk = HEAD < 80 ? p.x > 27 && p.y > r.y + r.h - 28 : p.x > 75, vis = HEAD < 80 ? p.x <= 27 && p.y > r.y + r.h - 28 : p.x > 53; if (lk) r.t.lock = !r.t.lock; else if (vis) r.t[r.t.type === 'v' ? 'hide' : 'mute'] = !r.t[r.t.type === 'v' ? 'hide' : 'mute']; commit(); refresh(); } return; }
  if (p.y < RULER || Math.abs(p.x - X(S.t)) < (touch ? 9 : 0)) { drag = { kind: 'scrub' }; seek(snapF(Math.max(0, T(p.x)))); return; }
  const h = hit(e);
  if (e.button === 1) { drag = { kind: 'pan', x: p.x, y: p.y, sx: S.sx, sy: S.sy }; return; }
  if (h?.cue) { S.cueSel = h.cue.id; S.sel.clear(); seek(h.cue.s + .001); emit('select'); emit('cue', h.cue); return; }
  S.cueSel = null;
  if (S.tool === 'razor' && h?.c) { splitAt(h.c, snapF(T(p.x))); return; }
  if (S.tool === 'hand') { drag = { kind: 'pan', x: p.x, y: p.y, sx: S.sx, sy: S.sy }; cv.style.cursor = 'grabbing'; return; }
  if (S.tool === 'zoom') { zoom(S.px * (e.altKey ? 1 / 1.6 : 1.6), p.x); return; }
  if (S.tool === 'track' && h?.r) { const t0 = h.c ? h.c.start : T(p.x), L = S.p.clips.filter(c => (e.shiftKey || c.track === h.r.t.id) && c.start >= t0 - EPS && !locked(c)); S.sel = new Set(L.map(c => c.id)); emit('select'); if (L.length && h.c) drag = { kind: 'move', x: p.x, y: p.y, c: h.c, row: h.r.t, ids: new Set(S.sel), orig: L.map(c => ({ c, o: copy(c) })), moved: false }; return; }
  if (['rippleedit', 'roll', 'rate', 'slip', 'slide'].includes(S.tool) && h?.c) {
    const c = h.c, all = onTrack(c.track), i = all.indexOf(c), left = p.x < (X(c.start) + X(end(c))) / 2; S.sel = new Set([c.id]); emit('select'); if (locked(c)) return;
    const prev = all[i - 1] && Math.abs(end(all[i - 1]) - c.start) < .02 ? all[i - 1] : null, next = all[i + 1] && Math.abs(all[i + 1].start - end(c)) < .02 ? all[i + 1] : null;
    if (S.tool === 'roll' && !(left ? prev : next)) return emit('toast', 'Rolling edit needs two clips that touch. Grab the cut between them.');
    if (S.tool === 'slide' && !(prev && next)) return emit('toast', 'Slide needs a clip with another clip touching on each side');
    if ((S.tool === 'slip' || S.tool === 'rate') && c.kind !== 'video' && c.kind !== 'audio') return emit('toast', 'That tool works on video and sound clips');
    drag = { kind: 'tool', tool: S.tool, edge: left ? 'l' : 'r', x: p.x, y: p.y, c, prev, next, ids: new Set([c.id]), after: all.slice(i + 1), orig: all.map(c => ({ c, o: copy(c) })), moved: false }; return;
  }
  if (!h?.c) { drag = touch ? { kind: 'pan', x: p.x, y: p.y, sx: S.sx, sy: S.sy, tap: true } : { kind: 'marquee', x0: p.x, y0: p.y, add: e.shiftKey ? new Set(S.sel) : null }; if (!e.shiftKey && !touch) { S.sel.clear(); emit('select'); } return; }
  if (S.smartTrim && S.tool === 'select' && h.edge && !e.shiftKey && !locked(h.c)) {            // selection tool that ripples and rolls
    const c = h.c, all = onTrack(c.track), i = all.indexOf(c), left = h.edge === 'l', o = left ? all[i - 1] : all[i + 1], touch2 = o && Math.abs(left ? end(o) - c.start : o.start - end(c)) < .02, close = Math.abs(p.x - X(left ? c.start : end(c))) < 3.5;
    S.sel = new Set([c.id]); emit('select'); drag = { kind: 'tool', tool: touch2 && close ? 'roll' : 'rippleedit', edge: h.edge, x: p.x, y: p.y, c, prev: left && touch2 ? o : null, next: !left && touch2 ? o : null, ids: new Set([c.id]), after: all.slice(i + 1), orig: all.map(c => ({ c, o: copy(c) })), moved: false }; return;
  }
  const was = S.sel.has(h.c.id);
  if (touch && !was) { drag = { kind: 'pan', x: p.x, y: p.y, sx: S.sx, sy: S.sy, tap: true, c: h.c }; return; }
  if (e.shiftKey) { was ? S.sel.delete(h.c.id) : S.sel.add(h.c.id); } else if (!was) S.sel = new Set([h.c.id]);
  emit('select'); if (locked(h.c)) return;
  const own = h.edge ? [h.c] : selected().filter(c => !locked(c));
  drag = { kind: h.edge ? 'trim' : 'move', edge: h.edge, x: p.x, y: p.y, c: h.c, row: h.r.t, ids: new Set(own.map(c => c.id)), orig: own.map(c => ({ c, o: JSON.parse(JSON.stringify(c)) })), moved: false };
}
const copy = c => JSON.parse(JSON.stringify(c)), timedC = c => c.kind === 'video' || c.kind === 'audio';
const headroom = c => timedC(c) ? c.in / c.speed : Infinity, tailroom = c => maxDur(c) - c.dur;       // unused footage before and after a clip
function toolMove(d) {
  const { tool, edge, c, prev, next, after } = drag, min = 1 / S.p.fps, lim = (v, a, b) => clamp(snapF(v), a, Math.max(a, b));
  const s = tool === 'slip' ? null : snapTo([(edge === 'l' && tool !== 'slide' ? c.start : tool === 'slide' ? c.start : end(c)) + d], new Set([c.id, prev?.id, next?.id].filter(Boolean))); if (s) { d += s.d; snapLine = s.q; }
  if (tool === 'rippleedit') {
    let k; if (edge === 'r') { d = lim(d, min - c.dur, tailroom(c)); c.dur += d; k = d; } else { d = lim(d, -headroom(c), c.dur - min); const st = c.start; trimStart(c, d); c.start = st; k = -d; }
    after.forEach(x => x.start += k); snapLine = null; seekSoft(edge === 'r' ? end(c) - min : c.start);
  } else if (tool === 'roll') { const a = edge === 'l' ? prev : c, b = edge === 'l' ? c : next; d = lim(d, Math.max(min - a.dur, -headroom(b)), Math.min(tailroom(a), b.dur - min)); a.dur += d; trimStart(b, d); seekSoft(b.start); }
  else if (tool === 'slide') { d = lim(d, Math.max(min - prev.dur, -headroom(next)), Math.min(tailroom(prev), next.dur - min)); prev.dur += d; c.start += d; trimStart(next, d); seekSoft(c.start); }
  else if (tool === 'slip') { const m = mediaOf(c); c.in = clamp(c.in - d * c.speed, 0, Math.max(0, (m?.dur || 0) - c.dur * c.speed)); seekSoft(clamp(S.t, c.start, end(c) - min)); }
  else if (tool === 'rate') { const e0 = end(c), others = onTrack(c.track).filter(x => x !== c), lo = Math.max(0, ...others.filter(x => end(x) <= c.start + EPS).map(end)), hi = Math.min(Infinity, ...others.filter(x => x.start >= e0 - EPS).map(x => x.start)), src = c.dur * c.speed; const dur = clamp(snapF(edge === 'r' ? c.dur + d : c.dur - d), Math.max(min, src / 8), Math.min(src / .1, edge === 'r' ? hi - c.start : e0 - lo)); setSpeed(c, src / dur); if (edge === 'l') c.start = e0 - c.dur; }
}
function snapTo(ts, skip) {                          // nearest edge, playhead or marker
  if (!S.snap) return null; const lim = 9 / S.px, c = [0, S.t, ...S.p.markers.map(m => m.t)]; for (const k of S.p.clips) if (!skip.has(k.id)) c.push(k.start, end(k)); let best = null;
  for (const t of ts) for (const q of c) { const d = q - t; if (Math.abs(d) < lim && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, q }; } return best;
}
function move(e) {
  const p = pos(e); hover = p; if (pts.has(e.pointerId)) pts.set(e.pointerId, p);
  if (pinch && pts.size === 2) { const [a, b] = [...pts.values()]; zoom(pinch.px * Math.max(20, Math.abs(a.x - b.x)) / pinch.d, (a.x + b.x) / 2); return; }
  if (!drag) { const h = hit(e); cv.style.cursor = p.y < RULER ? 'ew-resize' : S.tool === 'razor' ? 'crosshair' : S.tool === 'hand' ? 'grab' : S.tool === 'zoom' ? (e.altKey ? 'zoom-out' : 'zoom-in') : S.tool === 'track' ? 'e-resize' : S.tool !== 'select' ? (h?.c ? S.tool === 'slip' || S.tool === 'slide' ? 'ew-resize' : 'col-resize' : 'default') : h?.edge ? 'col-resize' : h?.c ? 'grab' : 'default'; if (S.tool === 'razor') paint(); return; }
  if (drag.kind === 'scrub') { if (p.x > W - 20) S.sx += 12; if (p.x < HEAD + 10) S.sx -= 12; seek(snapF(Math.max(0, T(p.x)))); return; }
  if (drag.kind === 'pan') { if (Math.hypot(p.x - drag.x, p.y - drag.y) > 6) drag.tap = false; if (!drag.tap) { S.sx = drag.sx - (p.x - drag.x); S.sy = drag.sy - (p.y - drag.y); paint(); } return; }
  if (drag.kind === 'marquee') { drag.x1 = p.x; drag.y1 = p.y; const a = T(Math.min(drag.x0, p.x)), b = T(Math.max(drag.x0, p.x)), y0 = Math.min(drag.y0, p.y), y1 = Math.max(drag.y0, p.y); S.sel = new Set(drag.add || []); for (const r of rows()) if (r.t && r.y < y1 && r.y + r.h > y0) for (const c of onTrack(r.t.id)) if (c.start < b && end(c) > a) S.sel.add(c.id); emit('select'); return; }
  if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) < 4) return; drag.moved = true; cv.style.cursor = drag.kind === 'move' ? 'grabbing' : 'col-resize';
  let d = (p.x - drag.x) / S.px; for (const { c, o } of drag.orig) Object.assign(c, JSON.parse(JSON.stringify(o))); snapLine = null;
  if (drag.kind === 'tool') toolMove(d);
  else if (drag.kind === 'trim') {
    const c = drag.c, o = drag.orig[0].o, min = 1 / S.p.fps, timed = c.kind === 'video' || c.kind === 'audio', others = onTrack(c.track).filter(x => x !== c), s = snapTo([(drag.edge === 'l' ? o.start : end(o)) + d], drag.ids); if (s) { d += s.d; snapLine = s.q; }
    if (drag.edge === 'l') { const prev = Math.max(0, ...others.filter(x => end(x) <= o.start + EPS).map(end)); d = clamp(snapF(o.start + d) - o.start, Math.max(prev - o.start, timed ? -o.in / o.speed : -Infinity), o.dur - min); trimStart(c, d); seekSoft(c.start); }
    else { const nx = Math.min(Infinity, ...others.filter(x => x.start >= end(o) - EPS).map(x => x.start)); c.dur = clamp(snapF(end(o) + d) - o.start, min, Math.min(nx - o.start, maxDur(o))); seekSoft(end(c) - min); }
  } else {
    const s = snapTo(drag.orig.flatMap(({ o }) => [o.start + d, end(o) + d]), drag.ids); if (s) { d += s.d; snapLine = s.q; }
    d = Math.max(d, -Math.min(...drag.orig.map(({ o }) => o.start))); const first = drag.orig[0].o; d = snapF(first.start + d) - first.start;
    const r = rowAt(p.y); let k = 0; const L = S.p.tracks.filter(t => t.type === drag.row.type); if (r?.t && r.t.type === drag.row.type) k = L.indexOf(r.t) - L.indexOf(drag.row);
    const ok = drag.orig.every(({ o }) => { const q = S.p.tracks.filter(t => t.type === track(o.track).type), z = q[q.findIndex(t => t.id === o.track) + k]; return z && !z.lock; });
    for (const { c, o } of drag.orig) { c.start = Math.max(0, o.start + d); if (ok && k) { const q = S.p.tracks.filter(t => t.type === track(o.track).type); c.track = q[q.findIndex(t => t.id === o.track) + k].id; } }
  }
  refresh(); paint();
}
let softT = 0; const seekSoft = t => { if (performance.now() - softT > 60 && !S.playing) { softT = performance.now(); seek(Math.max(0, t)); } };
function up(e) {
  pts.delete(e.pointerId); if (pinch) { if (!pts.size) pinch = null; return; } if (!drag) return; const d = drag; drag = null; snapLine = null; cv.style.cursor = 'default';
  if (d.kind === 'pan' && d.tap) { S.sel = d.c ? new Set([d.c.id]) : new Set(); if (!d.c) seek(snapF(Math.max(0, T(d.x)))); emit('select'); }
  if (d.moved) { if (d.kind === 'move') overwrite(d.orig.map(x => x.c)); commit(); refresh(); } paint();
}
function cancel() { if (drag?.orig) for (const { c, o } of drag.orig) Object.assign(c, o); drag = null; snapLine = null; paint(); }
function wheel(e) { e.preventDefault(); if (e.ctrlKey || e.metaKey || e.altKey) zoom(S.px * Math.exp(-e.deltaY * .004), pos(e).x); else { const v = Math.abs(e.deltaY) > Math.abs(e.deltaX); if (v && !e.shiftKey && rows().bottom > H + 14) S.sy += e.deltaY; else S.sx += v ? e.deltaY : e.deltaX; paint(); } }
export function splitAt(c, t) { const b = splitClip(c, t); if (b) { S.sel = new Set([b.id]); commit(); emit('select'); refresh(); } return b; }
export function dropInfo(e, kind) { const p = pos(e), r = rowAt(p.y), type = kind === 'audio' ? 'a' : 'v', tr = r?.t?.type === type ? r.t : S.p.tracks.find(t => t.type === type); return { track: tr.id, start: snapF(Math.max(0, T(Math.max(p.x, HEAD)))) }; }
export function setGhost(x) { if (x && S.snap) { const s = snapTo([x.start, x.start + x.dur], new Set()); if (s) x.start = Math.max(0, x.start + s.d); } ghost = x; paint(); return x; }
