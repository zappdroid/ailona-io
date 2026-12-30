// Importing files: thumbnails, waveforms, a small 16 kHz copy of the sound for the smart tools, and .cube LUTs.
import { S, uid, store, emit, saveSoon, luts, end, gainAt, track } from './core.js?v=202612302126';

import * as C from './cloud.js?v=202612302126';

export const files = {};                             // media id -> {url, blob, thumbs, peaks, pcm, img}
const RATE = 16000;

export async function importFile(file) {
  const id = uid() + uid(), name = file.name || 'file', ext = name.split('.').pop().toLowerCase();
  if (ext === 'cube') {
    const L = parseCube(await file.text()); if (!L) throw Error(`${name} isn't a 3D .cube LUT`);
    luts[id] = L; const m = { id, name: name.replace(/\.cube$/i, ''), kind: 'lut', size: file.size };
    await keep(id, file); C.enqueue(m, file); S.p.media.push(m); saveSoon(); emit('media'); return m;
  }
  const url = URL.createObjectURL(file), m = { id, name, size: file.size, ext };
  try {
    if (file.type.startsWith('image/') || /^(png|jpe?g|webp|gif|avif|bmp|svg)$/.test(ext)) {
      const im = await loadImage(url); let blob = file;
      if (!/^(png|jpe?g|webp)$/.test(ext) || Math.max(im.naturalWidth, im.naturalHeight) > 5000) blob = await redraw(im);
      Object.assign(m, { kind: 'image', w: im.naturalWidth, h: im.naturalHeight, dur: 5 });
      files[id] = { url, blob, img: im };
    } else {
      const isAudio = file.type.startsWith('audio/') || /^(mp3|wav|m4a|aac|ogg|flac|opus)$/.test(ext), el = document.createElement('video');
      el.muted = true; el.playsInline = true; el.preload = 'auto';
      await new Promise((ok, no) => { el.onloadedmetadata = ok; el.onerror = () => no(Error(`This browser can't open ${name}. MP4 (H.264) works best.`)); el.src = url; setTimeout(() => no(Error(`${name} took too long to open`)), 25000); });
      if (!isFinite(el.duration)) await new Promise(ok => { el.ondurationchange = () => isFinite(el.duration) && ok(); el.currentTime = 1e7; setTimeout(ok, 5000); });
      if (!isFinite(el.duration) || !el.duration) throw Error(`${name} has no readable length`);
      const video = !isAudio && el.videoWidth > 0;
      Object.assign(m, { kind: video ? 'video' : 'audio', dur: el.duration, w: el.videoWidth, h: el.videoHeight, hasAudio: true });
      files[id] = { url, blob: file };
      if (video) makeThumbs(id, m);
    }
  } catch (e) { URL.revokeObjectURL(url); throw e.message ? e : Error(`Couldn't open ${name}`); }
  S.p.media.push(m); emit('media');
  try { await keep(id, files[id].blob); } catch { emit('toast', 'Not enough browser storage to remember this file. Export before you close the tab.'); }
  if (files[id].blob !== file) m.ext = 'png';
  m.size = files[id].blob.size; C.enqueue(m, files[id].blob);
  if (m.kind !== 'image') readSound(id, m);
  saveSoon(); return m;
}
const keep = (id, blob) => store('files', 'readwrite', s => s.put(blob, id));
const loadImage = url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(Error("This image can't be opened")); i.src = url; });
async function redraw(im) { const w = im.naturalWidth || 1000, h = im.naturalHeight || 1000, k = Math.min(1, 5000 / Math.max(w, h)), c = document.createElement('canvas'); c.width = w * k; c.height = h * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); return new Promise(r => c.toBlob(r, 'image/png')); }

export async function restore(p) {                   // reopen a saved project's files
  let lost = 0;
  for (const m of p.media) {
    if (files[m.id]) continue;
    const blob = await store('files', 'readonly', s => s.get(m.id)).catch(() => null);
    if (blob) C.enqueue(m, blob); else if (!C.isUp(m.id)) { lost++; continue; }          // not on this device: play it from the server
    if (m.kind === 'lut') { luts[m.id] = parseCube(await (blob || await fetch(C.fileUrl(m.id))).text()); continue; }
    files[m.id] = { url: blob ? URL.createObjectURL(blob) : C.fileUrl(m.id), blob };
    if (m.kind === 'image') files[m.id].img = await loadImage(files[m.id].url).catch(() => null);
    if (m.kind === 'video') makeThumbs(m.id, m);
    if (m.kind !== 'image') readSound(m.id, m);
  }
  return lost;
}

let thumbQ = Promise.resolve();
function makeThumbs(id, m) {
  thumbQ = thumbQ.then(async () => {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = files[id].url;
    await new Promise(r => { v.onloadeddata = r; v.onerror = r; setTimeout(r, 8000); });
    const n = Math.min(48, Math.max(4, Math.ceil(m.dur / 2))), h = 54, w = Math.max(20, Math.round(h * m.w / m.h)), cv = document.createElement('canvas');
    cv.width = w * n; cv.height = h; const g = cv.getContext('2d');
    files[id].thumbs = { cv, w, h, n, step: m.dur / n, ready: 0 };
    for (let i = 0; i < n; i++) {
      await new Promise(r => { v.onseeked = r; setTimeout(r, 1500); v.currentTime = Math.min(m.dur - .05, (i + .3) * m.dur / n); });
      g.drawImage(v, i * w, 0, w, h); files[id].thumbs.ready = i + 1;
      if (i === 0) { files[id].poster = cv.toDataURL && posterOf(cv, w, h); emit('media'); }
      emit('draw');
    }
    v.removeAttribute('src'); v.load();
  }).catch(console.warn);
}
const posterOf = (cv, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(cv, 0, 0); return c.toDataURL('image/jpeg', .8); };

let soundQ = Promise.resolve();
function readSound(id, m) {
  files[id].sound = soundQ = soundQ.then(async () => {
    const f = files[id];
    if ((f.blob?.size || m.size) > (f.blob ? 900e6 : 400e6)) { f.noPcm = true; emit('toast', `${m.name} is large, so its waveform and smart tools are off. Editing and export still work.`); return; }
    let buf;
    try { buf = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await (f.blob || await fetch(f.url)).arrayBuffer()); } catch { m.hasAudio = m.kind === 'audio'; f.noPcm = true; emit('media'); return; }
    const a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a, pcm = new Int16Array(a.length), per = RATE / 100, peaks = new Uint8Array(Math.ceil(a.length / per));
    for (let i = 0; i < a.length; i++) { const v = Math.max(-1, Math.min(1, (a[i] + b[i]) / 2)); pcm[i] = v * 32767; const q = i / per | 0, u = Math.abs(v) * 255; if (u > peaks[q]) peaks[q] = u; }
    f.pcm = pcm; f.peaks = peaks; m.hasAudio = true; emit('media'); emit('draw');
  }).catch(console.warn);
}

/* ---------- smart tools: work on the mixed voice tracks ---------- */
export async function voiceMix() {
  const cl = S.p.clips.filter(c => (c.kind === 'video' || c.kind === 'audio') && !track(c.track).bed && !track(c.track).mute && !c.off && files[c.media]);
  await Promise.all(cl.map(c => files[c.media].sound));
  const use = cl.filter(c => files[c.media].pcm), len = Math.max(0, ...use.map(end)), out = new Float32Array(Math.ceil(len * RATE));
  for (const c of use) {
    const pcm = files[c.media].pcm, i0 = Math.round(c.start * RATE), n = Math.min(out.length - i0, Math.round(c.dur * RATE));
    let g = 1; for (let i = 0; i < n; i++) { if (i % 800 === 0) g = gainAt(c, i / RATE); const j = (c.in * RATE + i * c.speed) | 0; if (j < pcm.length) out[i0 + i] += pcm[j] / 32768 * g; }
  }
  return { data: out, covered: use.map(c => [c.start, end(c)]) };
}
export function loudness(data) { const n = RATE / 50, out = new Float32Array(Math.ceil(data.length / n)); for (let i = 0; i < out.length; i++) { let s = 0, k = 0; for (let j = i * n; j < Math.min(data.length, (i + 1) * n); j++, k++) s += data[j] * data[j]; out[i] = 10 * Math.log10(s / Math.max(1, k) + 1e-10); } return out; }
export function findSilences({ data, covered }, db, minLen, pad) {
  const L = loudness(data), out = []; let a = -1;
  const inside = t => covered.some(([s, e]) => t >= s && t < e);
  for (let i = 0; i <= L.length; i++) {
    const quiet = i < L.length && L[i] < db && inside((i + .5) / 50);
    if (quiet && a < 0) a = i;
    if (!quiet && a >= 0) { let s = a / 50, e = i / 50; if (e - s >= minLen) { const atStart = covered.some(c => Math.abs(c[0] - s) < .03), atEnd = covered.some(c => Math.abs(c[1] - e) < .05); if (!atStart) s += pad; if (!atEnd) e -= pad; if (e - s > .08) out.push([Math.round(s * S.p.fps) / S.p.fps, Math.round(e * S.p.fps) / S.p.fps]); } a = -1; }
  }
  return out;
}
export function wav(data) {
  const b = new DataView(new ArrayBuffer(44 + data.length * 2)), w = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); b.setUint32(4, 36 + data.length * 2, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, RATE, true); b.setUint32(28, RATE * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i])) * 32767, true);
  return new Blob([b], { type: 'audio/wav' });
}
function parseCube(txt) {
  let size = 0; const v = [];
  for (const l of txt.split('\n')) { const s = l.trim(); if (/^LUT_3D_SIZE/.test(s)) size = +s.split(/\s+/)[1]; else if (/^[-\d.]/.test(s)) { const n = s.split(/\s+/).map(Number); if (n.length === 3) v.push(...n); } }
  return size >= 2 && size <= 65 && v.length === size ** 3 * 3 && v.every(isFinite) ? { size, data: new Float32Array(v) } : null;
}
