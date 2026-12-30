// Preview: WebGL compositor, playback clock, sound, and text drawing (also used to make the export's text images).
import { S, on, emit, layersAt, gainAt, srcTime, end, mediaOf, track, cubeFor, colorKey, total, extension, onTrack, clamp } from './core.js?v=202612301443';
import { files } from './media.js?v=202612301443';

export const FONTS = { 'Space Grotesk': [400, 600], Montserrat: [400, 700, 900], Poppins: [400, 700], Anton: [400], 'Bebas Neue': [400], 'Playfair Display': [400, 700], Caveat: [400, 700] };
export const fontsReady = Promise.all(Object.entries(FONTS).flatMap(([f, ws]) => ws.map(w => document.fonts.load(`${w} 40px "${f}"`).catch(() => 0))));

/* ---------- text ---------- */
const css = (st, px) => `${st.weight || 700} ${px}px "${st.font}", system-ui, sans-serif`;
function wrap(g, text, max) {
  const out = [];
  for (const line of text.split('\n')) { let cur = ''; for (const w of line.split(' ')) { const t = cur ? cur + ' ' + w : w; if (cur && g.measureText(t).width > max) { out.push(cur); cur = w; } else cur = t; } out.push(cur); }
  return out;
}
export function drawTitle(g, W, H, x) {
  const px = x.size / 100 * Math.min(W, H) * 1.0; g.clearRect(0, 0, W, H);
  g.font = css(x, px); if ('letterSpacing' in g) g.letterSpacing = (x.track || 0) / 100 * px + 'px';
  g.textBaseline = 'middle'; g.textAlign = x.align; g.lineJoin = 'round';
  const lines = wrap(g, x.upper ? x.text.toUpperCase() : x.text, W * .88), lh = px * (x.lead || 1.15), wide = Math.max(...lines.map(l => g.measureText(l).width)), h = lh * lines.length;
  const cx = x.align === 'left' ? W / 2 - wide / 2 : x.align === 'right' ? W / 2 + wide / 2 : W / 2, y0 = H / 2 - h / 2;
  if (x.box) { g.fillStyle = x.boxColor; const p = px * .35; g.beginPath(); g.roundRect(W / 2 - wide / 2 - p * 1.3, y0 - p * .6, wide + p * 2.6, h + p * 1.2, px * (x.round ?? .15)); g.fill(); }
  if (x.shadow) { g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = px * .18; g.shadowOffsetY = px * .05; }
  lines.forEach((l, i) => { const y = y0 + lh * (i + .5); if (x.stroke) { g.strokeStyle = x.strokeColor; g.lineWidth = px * x.stroke / 50; g.strokeText(l, cx, y); g.shadowColor = 'transparent'; } g.fillStyle = x.color; g.fillText(l, cx, y); });
  g.shadowColor = 'transparent';
}
export function drawCue(g, W, H, q, t) {              // returns the box it painted
  const st = S.p.captions.style, px = st.size / 100 * Math.min(W, H) * 1.0, up = s => st.upper ? s.toUpperCase() : s;
  g.font = css(st, px); if ('letterSpacing' in g) g.letterSpacing = '0px'; g.textBaseline = 'middle'; g.textAlign = 'left'; g.lineJoin = 'round';
  const sp = g.measureText(' ').width, rows = [[]]; let x = 0;
  for (const w of q.words) { const ww = g.measureText(up(w.w)).width; if (x && x + ww > W * .84) { rows.push([]); x = 0; } rows[rows.length - 1].push({ w, x, ww }); x += ww + sp; }
  const lh = px * 1.22, h = lh * rows.length, top = clamp(H * st.y / 100 - h / 2, px * .3, H - h - px * .3), box = [W, top - px * .4, 0, top + h + px * .4];
  rows.forEach((r, i) => {
    const wide = r[r.length - 1].x + r[r.length - 1].ww, x0 = (W - wide) / 2, y = top + lh * (i + .5);
    box[0] = Math.min(box[0], x0 - px * .5); box[2] = Math.max(box[2], x0 + wide + px * .5);
    if (st.bg === 'box') { g.fillStyle = 'rgba(0,0,0,.72)'; g.beginPath(); g.roundRect(x0 - px * .3, y - lh / 2, wide + px * .6, lh, px * .16); g.fill(); }
    for (const o of r) {
      const s = up(o.w.w), now = st.karaoke && t >= o.w.s && t < nextStart(q, o.w);
      if (st.bg === 'outline') { g.strokeStyle = '#000'; g.lineWidth = px * .2; g.strokeText(s, x0 + o.x, y); }
      if (st.bg === 'shadow') { g.shadowColor = 'rgba(0,0,0,.75)'; g.shadowBlur = px * .2; }
      g.fillStyle = now ? st.hi : st.color; g.fillText(s, x0 + o.x, y); g.shadowColor = 'transparent';
    }
  });
  return [Math.max(0, Math.floor(box[0])), Math.max(0, Math.floor(box[1])), Math.min(W, Math.ceil(box[2])), Math.min(H, Math.ceil(box[3]))];
}
export const nextStart = (q, w) => q.words[q.words.indexOf(w) + 1]?.s ?? q.e;

/* ---------- WebGL ---------- */
const VS = `#version 300 es
in vec2 a; uniform mat3 m; out vec2 uv; out vec2 scr; void main(){ uv=a; vec3 p=m*vec3(a,1.); scr=p.xy; gl_Position=vec4(p.x*2.-1.,1.-p.y*2.,0.,1.); }`;
const FS = `#version 300 es
precision highp float; precision highp sampler3D; in vec2 uv; in vec2 scr; out vec4 o; uniform sampler2D tex; uniform sampler3D lut; uniform bool useLut,pre,solid,mult; uniform float op,wipe; uniform vec4 crop,col; uniform vec4 key; uniform vec3 kb;
void main(){ if(scr.x>wipe||uv.x<crop.x||uv.y<crop.y||uv.x>1.-crop.z||uv.y>1.-crop.w) discard;
 vec4 c=solid?col:texture(tex,uv); if(pre&&c.a>0.) c.rgb/=c.a;
 if(useLut) c.rgb=texture(lut,c.rgb*(32./33.)+.5/33.).rgb;
 if(kb.x>=0.){ float cb=dot(c.rgb,vec3(-.168736,-.331264,.5)), cr=dot(c.rgb,vec3(.5,-.418688,-.081312)); float d=length(vec2(cb,cr)-key.xy)/1.41421356; c.a*=clamp((d-key.z)/max(key.w,.0001),0.,1.);
  if(kb.x==1.) c.g=min(c.g,max(c.r,c.b)); if(kb.x==2.) c.b=min(c.b,max(c.r,c.g)); }
 float a=c.a*op; o=vec4(c.rgb*a,a); }`;
let gl, cv, prog, U = {}, texs = new Map(), lutTex = new Map();
export function initGL(canvas) {
  cv = canvas; gl = canvas.getContext('webgl2', { alpha: false, antialias: true, preserveDrawingBuffer: true });
  if (!gl) return false;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(o)); return o; };
  prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog); gl.useProgram(prog);
  for (const n of ['m', 'tex', 'lut', 'useLut', 'pre', 'solid', 'op', 'wipe', 'crop', 'col', 'key', 'kb']) U[n] = gl.getUniformLocation(prog, n);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(U.tex, 0); gl.uniform1i(U.lut, 1); gl.enable(gl.BLEND);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_3D, gl.createTexture()); gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, 1, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(4)); gl.activeTexture(gl.TEXTURE0);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); }); canvas.addEventListener('webglcontextrestored', () => { texs.clear(); lutTex.clear(); initGL(canvas); render(); });
  sizeCanvas(); return true;
}
export let previewMax = 1280;
export function setPreview(m) { previewMax = m; sizeCanvas(); refresh(); }
export function sizeCanvas(max = previewMax) { const k = Math.min(1, max / Math.max(S.p.w, S.p.h)); cv.width = Math.round(S.p.w * k); cv.height = Math.round(S.p.h * k); }
export const canvas = () => cv;
function texFor(id, src, ver, premult) {
  let t = texs.get(id);
  if (!t) { t = { t: gl.createTexture(), ver: null }; texs.set(id, t); gl.bindTexture(gl.TEXTURE_2D, t.t); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v); }
  gl.bindTexture(gl.TEXTURE_2D, t.t);
  if (t.ver !== ver || ver === null) { gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premult); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); t.ver = ver; }
  t.used = performance.now();
}
function bindLut(c) {
  const key = colorKey(c); if (!key) return false;
  let t = lutTex.get(key); gl.activeTexture(gl.TEXTURE1);
  if (!t) {
    if (lutTex.size > 24) { const [k, v] = lutTex.entries().next().value; gl.deleteTexture(v); lutTex.delete(k); }
    const d = cubeFor(c), u = new Uint8Array(33 ** 3 * 4); for (let i = 0, j = 0; i < d.length; i += 3) { u[j++] = d[i] * 255 + .5; u[j++] = d[i + 1] * 255 + .5; u[j++] = d[i + 2] * 255 + .5; u[j++] = 255; }
    t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 33, 33, 33, 0, gl.RGBA, gl.UNSIGNED_BYTE, u);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); lutTex.set(key, t);
  } else gl.bindTexture(gl.TEXTURE_3D, t);
  gl.activeTexture(gl.TEXTURE0); return true;
}
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const FULL = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function quad({ m = FULL, op = 1, wipe = 9, crop = [0, 0, 0, 0], col = null, lut = false, pre = false, key = null, blend = 'normal' }) {
  gl.uniformMatrix3fv(U.m, false, m); gl.uniform1f(U.op, op); gl.uniform1f(U.wipe, wipe); gl.uniform4fv(U.crop, crop); gl.uniform1i(U.solid, col ? 1 : 0); gl.uniform4fv(U.col, col || [0, 0, 0, 1]); gl.uniform1i(U.useLut, lut ? 1 : 0); gl.uniform1i(U.pre, pre ? 1 : 0);
  if (key) { const [r, g, b] = hex(key.color); gl.uniform4f(U.key, -.168736 * r - .331264 * g + .5 * b, .5 * r - .418688 * g - .081312 * b, key.sim, key.blend); gl.uniform3f(U.kb, g > r && g > b ? 1 : b > r && b > g ? 2 : 0, 0, 0); } else gl.uniform3f(U.kb, -1, 0, 0);
  if (blend === 'screen') gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR); else if (blend === 'add') gl.blendFunc(gl.ONE, gl.ONE); else if (blend === 'multiply') gl.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA); else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}
// clip rectangle -> screen, in 0..1 units
export function matrix(L, sw, sh, W = S.p.w, H = S.p.h) {
  const s = Math.min(W / sw, H / sh) * L.scale, w = sw * s, h = sh * s, r = L.rot * Math.PI / 180, co = Math.cos(r), si = Math.sin(r), f = L.c.flip ? -1 : 1, cx = W / 2 + L.x * W, cy = H / 2 + L.y * H;
  const ax = co * w * f, ay = si * w * f, bx = -si * h, by = co * h;
  return [ax / W, ay / H, 0, bx / W, by / H, 0, (cx - ax / 2 - bx / 2) / W, (cy - ay / 2 - by / 2) / H, 1];
}
export const sourceSize = c => { const m = mediaOf(c); return m?.w ? [m.w, m.h] : [S.p.w, S.p.h]; };
const scratch = new Map();
function titleCanvas(c) {
  const key = JSON.stringify(c.text) + cv.width + 'x' + cv.height; let s = scratch.get(c.id);
  if (!s) { s = { cv: document.createElement('canvas') }; scratch.set(c.id, s); }
  if (s.key !== key) { s.cv.width = cv.width; s.cv.height = cv.height; drawTitle(s.cv.getContext('2d'), cv.width, cv.height, c.text); s.key = key; }
  return s;
}
let capCv = document.createElement('canvas'), capKey = '';
export const cueAt = t => S.p.captions.show ? S.p.captions.cues.find(q => t >= q.s && t < q.e) : null;

// parked at the very end: keep showing the last frame
const shown = () => S.playing ? S.t : Math.max(0, Math.min(S.t, total() - .5 / S.p.fps));
// what is painted so far, as a texture, so an adjustment layer can recolour it
function under() { let t = texs.get('under'); if (!t) { texFor('under', new ImageData(1, 1), 0, false); t = texs.get('under'); } gl.bindTexture(gl.TEXTURE_2D, t.t); gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGB, 0, 0, cv.width, cv.height, 0); t.used = performance.now(); }
// a stretch rendered on the server plays instead of the live layers, until the edit changes
const cacheKey = () => JSON.stringify([S.p.clips, S.p.tracks, S.p.captions, S.p.w, S.p.h, S.p.bg, S.p.mvol]);
export function setCache(a, b, url) { dropCache(); const el = document.createElement('video'); el.src = url; el.preload = 'auto'; el.playsInline = true; S.cache = { a, b, el, key: cacheKey() }; if (ac) wire(S.cache); emit('draw'); }
export function dropCache() { if (S.cache) { S.cache.el.pause(); S.cache.gain?.disconnect(); URL.revokeObjectURL(S.cache.el.src); S.cache = null; emit('draw'); } }
on('change', () => { if (S.cache && S.cache.key !== cacheKey()) dropCache(); }); on('load', dropCache);
const cached = t => S.playing && S.cache && t >= S.cache.a && t < S.cache.b - .03 && S.cache.el.readyState >= 2;
export function render() {
  if (!gl) return;
  if (cached(S.t) && !S.cache.el.paused) { gl.viewport(0, 0, cv.width, cv.height); texFor('cache', S.cache.el, null, false); quad({}); return; }
  const t = shown(); gl.viewport(0, 0, cv.width, cv.height); const b = hex(S.p.bg); gl.clearColor(...b, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  for (const L of layersAt(t)) {
    const c = L.c, crop = [c.crop.l, c.crop.t, c.crop.r, c.crop.b], base = { op: L.op, wipe: L.wipe ?? 9, crop, blend: c.blend, key: c.key.on ? c.key : null };
    if (L.before) quad({ col: [0, 0, 0, 1], op: L.before });
    if (c.kind === 'adjust') { if (bindLut(c)) { under(); quad({ m: [1, 0, 0, 0, -1, 0, 0, 1, 1], op: L.op, lut: true }); } continue; }
    if (c.kind === 'color') quad({ ...base, key: null, m: matrix(L, S.p.w, S.p.h), col: [...hex(c.fill), 1] });
    else if (c.kind === 'text') { const s = titleCanvas(c); texFor(c.id, s.cv, s.key, true); quad({ ...base, m: matrix(L, S.p.w, S.p.h), pre: true }); }
    else {
      const f = files[c.media]; if (!f) continue; const [sw, sh] = sourceSize(c);
      if (c.kind === 'image') { if (!f.img) continue; texFor(c.media, f.img, 1, true); quad({ ...base, m: matrix(L, sw, sh), pre: true, lut: bindLut(c) }); }
      else { const el = els.get(c.id)?.el; if (!el || el.readyState < 2) { if (!texs.has(c.id)) continue; gl.bindTexture(gl.TEXTURE_2D, texs.get(c.id).t); } else texFor(c.id, el, null, false); quad({ ...base, m: matrix(L, sw, sh), lut: bindLut(c) }); }
    }
    if (L.after) quad({ col: [0, 0, 0, 1], op: L.after });
  }
  const q = cueAt(t);
  if (q) {
    const wi = S.p.captions.style.karaoke ? q.words.findIndex(w => t >= w.s && t < nextStart(q, w)) : 0, key = [q.id, wi, cv.width, cv.height, JSON.stringify(S.p.captions.style), q.words.map(w => w.w).join(' ')].join('|');
    if (key !== capKey) { capCv.width = cv.width; capCv.height = cv.height; drawCue(capCv.getContext('2d'), cv.width, cv.height, q, t); capKey = key; }
    texFor('captions', capCv, key, true); quad({ pre: true });
  }
  if (texs.size > 40) for (const [id, x] of texs) if (performance.now() - x.used > 20000) { gl.deleteTexture(x.t); texs.delete(id); }
}

/* ---------- playback ---------- */
const els = new Map(); let ac, master, t0 = 0, at = 0, rate = 1;
export let meter = null, meters = null;
export function audio() {
  if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' }); master = ac.createGain(); const lim = ac.createDynamicsCompressor(); lim.threshold.value = -3; lim.ratio.value = 20; lim.attack.value = .002; lim.knee.value = 0; master.connect(lim); lim.connect(ac.destination); meter = ac.createAnalyser(); meter.fftSize = 512; lim.connect(meter); const sp = ac.createChannelSplitter(2); lim.connect(sp); meters = [0, 1].map(i => { const a = ac.createAnalyser(); a.fftSize = 1024; sp.connect(a, i); return a; }); audio.out = lim; if (S.cache) setTimeout(() => S.cache && wire(S.cache), 0); for (const e of els.values()) wire(e); }
  return ac;
}
function wire(e) { if (!ac || e.gain) return; try { const s = ac.createMediaElementSource(e.el); e.gain = ac.createGain(); e.gain.gain.value = 0; e.hp = ac.createBiquadFilter(); e.hp.type = 'highpass'; e.hp.frequency.value = 10; s.connect(e.hp); e.hp.connect(e.gain); e.gain.connect(master); e.el.muted = false; } catch (x) { console.warn(x); } }
function element(c) {
  let e = els.get(c.id); const f = files[c.media]; if (!f) return null;
  if (!e) {
    const el = document.createElement(c.kind === 'audio' ? 'audio' : 'video'); el.preload = 'auto'; el.playsInline = true; el.muted = !ac; el.src = f.url; e = { el, media: c.media };
    el.addEventListener('seeked', () => { if (!S.playing) render(); }); el.addEventListener('loadeddata', () => { if (!S.playing) render(); });
    els.set(c.id, e); wire(e);
  }
  e.used = performance.now(); return e;
}
function sync() {
  const t = shown(), now = performance.now(), ahead = S.playing ? 2.5 : 0;
  const hit = cached(t), Q = S.cache;
  if (Q) { if (hit) { if (Q.el.paused) { Q.el.currentTime = t - Q.a; Q.el.play().catch(() => { }); } else if (Math.abs(Q.el.currentTime - (t - Q.a)) > .25) Q.el.currentTime = t - Q.a; Q.el.playbackRate = rate; if (Q.gain) Q.gain.gain.value = 1; } else if (!Q.el.paused) { Q.el.pause(); if (Q.gain) Q.gain.gain.value = 0; } }
  for (const tr of S.p.tracks) {
    const cl = onTrack(tr.id).filter(c => !c.off);
    cl.forEach((c, i) => {
      if (c.kind !== 'video' && c.kind !== 'audio') return;
      const stop = end(c) + (c.kind === 'video' ? extension(cl, i) : 0), live = !hit && t >= c.start - 1e-6 && t < stop;
      if (!live && !(t < c.start && c.start - t < ahead)) { const e = els.get(c.id); if (e && !e.el.paused) e.el.pause(); if (e?.gain) e.gain.gain.value = 0; return; }
      if (tr.hide && c.kind === 'video' && tr.mute) return;
      const e = element(c); if (!e) return; const el = e.el, m = mediaOf(c), want = clamp(srcTime(c, Math.max(0, t - c.start)) + .001, 0, (m?.dur || 1e9) - .02);
      if (el.playbackRate !== c.speed * rate) { el.preservesPitch = true; try { el.playbackRate = clamp(c.speed * rate, .0625, 16); } catch { } }
      if (e.hp) e.hp.frequency.value = c.clean ? 90 : 10;
      if (e.gain) e.gain.gain.setTargetAtTime(live && S.playing && !tr.mute ? gainAt(c, t - c.start) : 0, ac.currentTime, .008);
      if (live && S.playing && want < (m?.dur || 1e9) - .05) {
        if (Math.abs(el.currentTime - want) > (el.paused ? .06 : .2) && now - (e.sought || 0) > 350) { el.currentTime = want; e.sought = now; }
        if (el.paused) el.play().catch(() => { });
      } else { if (!el.paused) el.pause(); if (Math.abs(el.currentTime - want) > .008 && !el.seeking) el.currentTime = want; else if (el.seeking) e.again = true; }
      if (e.again && !el.seeking) { e.again = false; el.currentTime = want; }
    });
  }
  for (const [id, e] of els) if (!S.p.clips.some(c => c.id === id && c.media === e.media) || (now - e.used > 12000 && els.size > 10)) { e.el.pause(); e.gain?.disconnect(); e.hp?.disconnect(); e.el.removeAttribute('src'); e.el.load(); els.delete(id); }
}
const clock = () => ac && ac.state === 'running' ? ac.currentTime : performance.now() / 1000;
let src = '';
function loop() {
  if (!S.playing) return;
  const k = ac && ac.state === 'running' ? 'a' : 'p'; if (k !== src) { src = k; t0 = clock(); at = S.t; }
  S.t = at + (clock() - t0) * rate;
  if (S.t >= total()) { S.t = total(); pause(); emit('ended'); return; }
  sync(); render(); emit('time'); requestAnimationFrame(loop);
}
export function play(r = 1) {
  if (!total()) return; audio(); ac.resume(); if (S.t >= total() - .03) S.t = 0;
  rate = r; S.playing = true; src = ''; at = S.t; t0 = clock(); emit('play'); requestAnimationFrame(loop);
}
export function pause() { S.playing = false; if (S.cache) { S.cache.el.pause(); if (S.cache.gain) S.cache.gain.gain.value = 0; } S.t = Math.round(S.t * S.p.fps) / S.p.fps; for (const e of els.values()) { e.el.pause(); if (e.gain) e.gain.gain.value = 0; } emit('play'); refresh(); }
export const toggle = () => S.playing ? pause() : play();
let pend = false;
export function refresh() { if (S.playing || pend) return; pend = true; requestAnimationFrame(() => { pend = false; if (S.playing) return; sync(); render(); emit('time'); }); }
export function seek(t) { S.t = clamp(t, 0, Math.max(total(), 0)); if (S.playing) { at = S.t; t0 = clock(); } else refresh(); emit('time'); }
// after a seek is requested while the last one is still loading, catch up
setInterval(() => { if (!S.playing && [...els.values()].some(e => e.again)) { sync(); render(); } }, 120);
export async function settle() { for (let i = 0; i < 100; i++) { sync(); await new Promise(r => setTimeout(r, 40)); if (layersAt(S.t).every(L => L.c.kind !== 'video' || !files[L.c.media] || (els.get(L.c.id)?.el.readyState >= 2 && !els.get(L.c.id).el.seeking && !els.get(L.c.id).again))) break; } render(); }
export function reset() { for (const e of els.values()) { e.el.pause(); e.gain?.disconnect(); e.el.removeAttribute('src'); } els.clear(); scratch.clear(); if (cv) sizeCanvas(); }
on('change', () => { if (cv) refresh(); }); on('media', () => { if (cv) refresh(); });
on('change', () => { if (cv) { const k = Math.min(1, previewMax / Math.max(S.p.w, S.p.h)); if (cv.width !== Math.round(S.p.w * k) || cv.height !== Math.round(S.p.h * k)) sizeCanvas(); } });
