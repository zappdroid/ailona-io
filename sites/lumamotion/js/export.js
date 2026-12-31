// Talks to the ailona VPS: uploads, final renders, speech to text. Plus a real-time browser export as a backup.
import { S, layersAt, cubeFor, colorKey, onTrack, total, mediaOf, end, commit, cuesFromWords, emit, trackGain } from './core.js?v=202612311851';
import { files, voiceMix, wav } from './media.js?v=202612311851';
import * as E from './engine.js?v=202612311851';

import { call, post, ensure } from './cloud.js?v=202612311851';

const API = '/api/motion', onServer = new Map();
export const health = () => call('/health').catch(() => null);
const stopIf = c => { if (c?.stop) throw Object.assign(Error('Cancelled'), { cancelled: true }); };

export async function upload(blob, kind, prog = () => { }, ctl) {
  const { id, chunk } = await post('/upload', { kind, size: blob.size }); let off = 0, tries = 0;
  while (off < blob.size) {
    stopIf(ctl);
    try { off = (await call(`/upload/${id}?offset=${off}`, { method: 'PUT', body: blob.slice(off, off + chunk) })).got; tries = 0; prog(off / blob.size); }
    catch (e) { if (e.status === 409 && e.data) { off = e.data.got; continue; } if (e.status && e.status < 500 || ++tries > 4) throw e; await new Promise(r => setTimeout(r, 800 * tries)); }
  }
  return id;
}
async function mediaId(key, blob, kind, prog, ctl) {
  const had = onServer.get(key); if (had) { try { const s = await call('/upload/' + had); if (s.got === s.size) { prog(1); return had; } } catch { } }
  const id = await upload(blob, kind, prog, ctl); onServer.set(key, id); return id;
}
async function waitJob(id, prog, ctl) {
  let miss = 0;
  for (; ;) {
    if (ctl?.stop) { post(`/jobs/${id}/cancel`, {}).catch(() => { }); stopIf(ctl); }
    let j; try { j = await call('/jobs/' + id); miss = 0; } catch (e) { if (e.status === 404 || ++miss > 8) throw e; await new Promise(r => setTimeout(r, 1500)); continue; }
    if (j.state === 'done') return j; if (j.state === 'error') throw Error(j.error); if (j.state === 'cancelled') throw Object.assign(Error('Cancelled'), { cancelled: true });
    prog(j.progress, j.state === 'queued' ? (j.ahead ? `Waiting, ${j.ahead} ahead of you` : 'Starting') : j.stage); await new Promise(r => setTimeout(r, 900));
  }
}
const png = cv => new Promise(r => cv.toBlob(r, 'image/png'));
export const outSize = short => { const k = short / Math.min(S.p.w, S.p.h), e = v => Math.round(v * k / 2) * 2; return [e(S.p.w), e(S.p.h)]; };

export async function serverRender({ short, fps, quality, format, loud, captions, range, only }, prog, ctl) {
  const P = S.p, [w, h] = outSize(short), video = format !== 'mp3'; await E.fontsReady;
  const inc = c => !c.off && (!only || only.has(c.id)), used = [...new Set(P.clips.filter(c => inc(c) && c.media && (video || c.kind !== 'image')).map(c => c.media))].map(id => P.media.find(m => m.id === id)), size = used.reduce((a, m) => a + (m.size || 0), 0) || 1, ids = {}; let done = 0;
  for (const m of used) { await Promise.race([ensure(m, files[m.id]?.blob, p => prog((done + p * m.size) / size * .4, 'Uploading your files')), new Promise((_, no) => { const k = setInterval(() => { if (ctl?.stop) { clearInterval(k); no(Object.assign(Error('Cancelled'), { cancelled: true })); } else if (ctl?.done) clearInterval(k); }, 300); })]); ids[m.id] = m.id; done += m.size || 0; }
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d', { willReadFrequently: true }), tracks = [], lutIds = {};
  for (const t of P.tracks) {
    const clips = [];
    for (const c of onTrack(t.id)) {
      if (!inc(c)) continue; const gain = only ? 1 : trackGain(c);
      stopIf(ctl); const m = mediaOf(c), o = { kind: c.kind, start: c.start, dur: c.dur, in: c.in, speed: c.speed, p: { ...c.p, vol: c.p.vol * gain }, kf: c.kf.vol ? { ...c.kf, vol: c.kf.vol.map(q => ({ t: q.t, v: q.v * gain })) } : c.kf, flip: c.flip, crop: c.crop, blend: c.blend, tin: c.tin, tout: c.tout, fi: c.fi, fo: c.fo, clean: c.clean };
      if (c.kind === 'text') { if (!video) continue; E.drawTitle(g, w, h, c.text); Object.assign(o, { kind: 'image', sw: w, sh: h, media: await mediaId('t' + w + JSON.stringify(c.text), await png(cv), 'image', () => { }, ctl) }); }
      else if (c.kind === 'adjust') { const k = colorKey(c); if (!k || !video) continue; o.lut = lutIds[k] ||= await mediaId('l' + k, new Blob([cubeFor(c)]), 'lut', () => { }, ctl); }
      else if (c.kind === 'color') o.color = c.fill;
      else { if (c.kind === 'image' && !video) continue; o.media = ids[c.media]; if (m.w) { o.sw = m.w; o.sh = m.h; } if (c.key.on && c.kind === 'video') o.key = c.key; const k = video && c.kind !== 'audio' && colorKey(c); if (k) o.lut = lutIds[k] ||= await mediaId('l' + k, new Blob([cubeFor(c)]), 'lut', () => { }, ctl); }
      clips.push(o);
    }
    tracks.push({ audioOnly: t.type === 'a', hide: !!t.hide, mute: !!t.mute, clips });
  }
  const spec = { w, h, fps, quality, format, loud, bg: P.bg, from: range?.[0] || 0, dur: range ? range[1] - range[0] : total(), tracks };
  if (video && captions && P.captions.show && P.captions.cues.length) {
    const blobs = [], list = []; let off = 0, i = 0;
    for (const q of P.captions.cues) {
      stopIf(ctl); prog(.4 + .05 * i++ / P.captions.cues.length, 'Drawing captions'); if (q.s >= spec.from + spec.dur || q.e <= spec.from) continue;
      const cuts = [q.s, ...(P.captions.style.karaoke ? q.words.map(x => x.s).filter(t => t > q.s + .01 && t < q.e) : []), q.e];
      for (let k = 0; k + 1 < cuts.length; k++) { g.clearRect(0, 0, w, h); const [x0, y0, x1, y1] = E.drawCue(g, w, h, q, cuts[k] + .0001), c2 = document.createElement('canvas'); c2.width = Math.max(1, x1 - x0); c2.height = Math.max(1, y1 - y0); c2.getContext('2d').drawImage(cv, -x0, -y0); const b = await png(c2); blobs.push(b); list.push({ s: cuts[k], e: cuts[k + 1], x: x0, y: y0, o: off, n: b.size }); off += b.size; }
    }
    if (list.length) { spec.captions = list; spec.pack = await upload(new Blob(blobs), 'pack', () => { }, ctl); }
  }
  const { job } = await post('/render', spec), j = await waitJob(job, (p, s) => prog(.45 + p * .55, s), ctl);
  return { url: `${API}/jobs/${job}/file?name=${encodeURIComponent(P.name)}`, size: j.size, name: `${P.name}.${format}` };
}
export async function transcribe({ language, model }, prog, ctl) {
  prog(0, 'Collecting the sound'); const mix = await voiceMix(); if (!mix.data.length) throw Error('There is no speech on the timeline yet. Add a clip with sound (music tracks are skipped).');
  const id = await upload(wav(mix.data), 'audio', p => prog(p * .3, 'Sending the sound'), ctl), { job } = await post('/transcribe', { media: id, language, model }), j = await waitJob(job, (p, s) => prog(.3 + p * .7, s), ctl);
  const words = j.result.words.filter(w => w.w && w.e > w.s); if (!words.length) throw Error("I couldn't hear any speech in this edit"); return words;
}
export async function browserRender({ short, captions }, prog, ctl) {
  const type = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)); if (!type) throw Error("This browser can't record video. Use the server export.");
  const show = S.p.captions.show; E.pause(); E.audio(); S.p.captions.show = show && captions; E.sizeCanvas(Math.max(...outSize(short))); S.t = 0; await E.settle();
  const dest = E.audio().createMediaStreamDestination(); E.audio.out.connect(dest); const st = E.canvas().captureStream(S.p.fps); dest.stream.getAudioTracks().forEach(t => st.addTrack(t));
  const rec = new MediaRecorder(st, { mimeType: type, videoBitsPerSecond: short >= 1080 ? 12e6 : 7e6 }), parts = []; rec.ondataavailable = e => e.data.size && parts.push(e.data); const stopped = new Promise(r => rec.onstop = r), T = total();
  rec.start(1000); E.play();
  await new Promise(r => { const k = setInterval(() => { prog(S.t / T, 'Recording in this tab. Keep it open and in front.'); if (!S.playing || ctl.stop) { clearInterval(k); r(); } }, 200); });
  E.pause(); await new Promise(r => setTimeout(r, 200)); rec.stop(); await stopped; E.audio.out.disconnect(dest); S.p.captions.show = show; E.sizeCanvas(); E.refresh(); stopIf(ctl);
  const b = new Blob(parts, { type: type.split(';')[0] }), ext = type.includes('mp4') ? 'mp4' : 'webm'; return { url: URL.createObjectURL(b), size: b.size, name: `${S.p.name}.${ext}` };
}
