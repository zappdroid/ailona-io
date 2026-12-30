/* LumaPixRoom: hands a photo from the library to LumaPixel and takes the result back as a new version.
   The original photo is never changed. The version sits on top of the original in a stack and keeps its layers. */
import { renderFile } from './export.js?v=202612302007';
import { withExif } from './exif.js?v=202612302007';

const MAX = 39.9e6;                                                     // LumaPixel opens pictures up to 40 megapixels
export function pixel(C) {
  const { $, S, K, P, cur, db, uid, toast, fail, dialog, esc, key, urls, touch, source, persist, flat, shrink, norm, outSize, saveK, all, queueThumb } = C;
  let app = null, wait = null, link = null, busy = false, seenEdits = '';   // link = id of the library photo the open document belongs to
  const X = { on: false, show, hide, edit, save };
  const status = () => { const n = $('#pxs'), p = link && P(link); n.hidden = !X.on; n.textContent = !app ? '' : p ? p.name + (app.dirty ? ' · not saved' : '') : app.dirty ? 'New picture · not saved' : ''; };
  const cover = t => { const w = $('#pxw'); w.hidden = !t; w.textContent = t || ''; };
  setInterval(() => { if (X.on) status(); }, 700);

  window.claude?.use?.('downloads').then(d => { window.DL = d; }).catch(() => {});
  window.PIXHOST = { get DL() { return window.DL || null; }, other: () => { link = null; }, save: () => save(), ready: null };
  function start() {
    return wait ||= new Promise((ok, no) => {
      const f = document.createElement('iframe'), t = setTimeout(() => { wait = null; f.remove(); no(new Error('LumaPixel did not start. Check the connection and try again.')); }, 45000);
      f.title = 'LumaPixel'; f.allow = 'clipboard-read; clipboard-write; fullscreen'; f.src = 'pixel.html';
      window.PIXHOST.ready = a => { clearTimeout(t); app = a; ok(a); }; $('#pix').append(f);
    });
  }
  function panel(on) { X.on = on; document.body.classList.toggle('pix', on); $('#pix').hidden = !on; $('#menu').hidden = true; status(); if (on) setTimeout(() => $('#pix iframe')?.contentWindow.focus(), 50); }
  function hide() { if (!X.on) return; panel(false); if (app?.dirty) toast('Your LumaPixel work is still open. Go back to Pixel to save it.', 4200); }
  async function show() {
    if (X.on) return; if (app) return panel(true);
    if (cur() && !cur().video) return edit(cur());
    cover('Opening LumaPixel…'); panel(true); try { await start(); cover(''); } catch (e) { panel(false); toast(e.message, 5000); }
  }
  /* unsaved work is never thrown away without asking */
  function guard() {
    if (!app?.dirty) return Promise.resolve(true);
    return new Promise(r => {
      let done = false; const end = v => { if (!done) { done = true; r(v); } };
      const D = dialog(`<h2>Save your LumaPixel work first?</h2><p>${link && P(link) ? `“${esc(P(link).name)}” has` : 'The open picture has'} changes that aren’t in the library yet.</p><div class="dlgb"><button class="ghost" data-x>Cancel</button><button class="ghost" id="pxn">Don’t save</button><button class="primary" id="pxy">Save</button></div>`, () => end(false));
      $('#pxn', D).onclick = () => { end(true); D.close(); }; $('#pxy', D).onclick = async () => { const p = save(true); done = true; D.close(); r(await p); };
    });
  }
  async function edit(p) {
    if (!p) return toast('Import a photo first.'); if (p.video) return toast('LumaPixel edits photos. LumaMotion edits video.'); if (busy) return;
    const now = JSON.stringify([p.id, p.edits]);
    if (app && link === p.id && (app.dirty || seenEdits === now)) { panel(true); if (seenEdits !== now) toast('Still showing your open work. Save it, then open the photo again to bring in the newer Develop edits.', 5500); return; }
    if (!await guard()) return;
    busy = true; cover('Opening LumaPixel…'); panel(true);
    try {
      const layers = p.psd && await db.get('files', p.src + ':psd'), name = p.name.replace(/\.[^.]+$/, ''), a = await start(); let small = 0;
      if (layers) { cover('Opening the layers…'); await a.layers(await layers.arrayBuffer(), name); }
      else {
        cover('Preparing the photo…'); const q = p.px ? { ...p, edits: null } : p, s = await source(p, true, touch ? undefined : C.R.max), [w, h] = outSize(q, norm(q.edits)), max = touch ? 16e6 : MAX, k = Math.min(1, Math.sqrt(max / (w * h)), Math.max(s.w, s.h) / Math.max(p.w, p.h)); small = k < .995;
        const b = await renderFile(C.R, q, s, { type: 'image/png', quality: 1, long: small ? Math.floor(Math.max(w, h) * k) : 0, meta: 'none' }), bm = await createImageBitmap(b); a.open(bm, name); bm.close();
      }
      link = p.id; seenEdits = now; a.clean(); cover(''); status(); $('#pix iframe').contentWindow.focus();
      if (small) toast('Opened at a smaller size: this photo is bigger than LumaPixel can edit here.', 5000); else if (p.px && p.edits) toast('This is the version without its Develop edits. Those stay on top in the library.', 5000);
    } catch (e) { console.error(e); link = null; panel(false); toast('Could not open it in LumaPixel: ' + (e.message || e), 6000); }
    finally { busy = false; }
  }
  const clear = c => { const t = document.createElement('canvas'); t.width = t.height = 200; const g = t.getContext('2d'); g.drawImage(c, 0, 0, 200, 200); const d = g.getImageData(0, 0, 200, 200).data; for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true; return false; };
  const blob = (c, type, q) => new Promise((r, j) => c.toBlob(b => b ? r(b) : j(new Error('This browser could not write the picture.')), type, q));
  async function save(quiet) {
    if (!app) return false; if (busy) return false; busy = true;
    if (X.on) toast('Saving…', 60000);
    try {
      const from = link && P(link), again = from?.px, c = app.flat(), w = c.width, h = c.height, png = clear(c), ext = png ? '.png' : '.jpg', psd = app.layered ? new Blob([await app.psd()], { type: 'image/vnd.adobe.photoshop' }) : null;
      const base = from || { name: 'Untitled', exif: {}, iptc: {}, keywords: [], people: [] }; let b = await blob(c, png ? 'image/png' : 'image/jpeg', .97); if (!png && from) b = await withExif(b, from, true).catch(() => b);
      const js = (k, q) => new Promise(r => k.toBlob(r, 'image/jpeg', q)), pv = shrink(c, w, h, 2048), th = await flat(shrink(pv, pv.width, pv.height, 480), js, .86), prev = await flat(pv, js, .93); c.width = c.height = 1;
      const stem = base.name.replace(/\.[^.]+$/, ''), stay = { size: b.size, w, h, psd: psd ? 1 : 0, mod: Date.now() }; let p;
      if (again) {                                                       // same version again: refresh it and any virtual copies of it
        p = from; const same = [...S.photos.values()].filter(q => q.src === p.src), turned = p.w !== w || p.h !== h;
        for (const q of same) { Object.assign(q, stay, { name: q.name.replace(/\.[^.]+$/, '') + ext }); if (turned && q.edits) { q.edits.crop = { x: 0, y: 0, w: 1, h: 1 }; q._te = JSON.stringify(q.edits); } }
        await db.addPhoto(persist(p), b, prev, th); if (same.length > 1) await db.putMany(same.map(persist));
        C.R.free(key(p, 0)); C.R.free(key(p, 1)); for (const q of same) { const u = urls.get(q.id); if (u) { URL.revokeObjectURL(u); urls.delete(q.id); } queueThumb(q.id); }
      } else {
        const id = uid(), names = new Set([...S.photos.values()].map(q => q.name)); let n = from ? stem + '-pixel' : app.name || 'Untitled', i = 1; const n0 = n; while (names.has(n + ext)) n = `${n0}-${++i}`;
        p = { ...(from ? JSON.parse(JSON.stringify(persist(from))) : { rating: 0, flag: '', label: 0, keywords: [], people: [], iptc: {}, exif: {}, folder: 'Made in LumaPixel', fdate: new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 19) }), id, src: id, name: n + ext, fp: 'px|' + id, added: Date.now(), px: 1, raw: false, edits: null, hist: [], ...stay };
        for (const k of ['lr', 'flat', 'copy', 'orig']) delete p[k]; if (p.faces) p.faces = []; const mates = [];
        if (from) { if (!from.stack) { from.stack = uid(); from.sk = 1; mates.push(from); } p.stack = from.stack; p.sk = Math.min(0, ...[...S.photos.values()].filter(q => q.stack === from.stack).map(q => q.sk || 0)) - 1; }
        await db.addPhoto(persist(p), b, prev, th); if (mates.length) await db.putMany(mates.map(persist)); p._te = JSON.stringify(p.edits); S.photos.set(id, p);
        if (from) { let hit = 0; K.collections.forEach(k => { if (k.ids?.includes(from.id)) { k.ids.push(id); hit = 1; } }); if (hit) saveK(); }
      }
      if (psd) await db.put('files', psd, p.src + ':psd'); else await db.del([['files', p.src + ':psd']]);
      link = p.id; seenEdits = JSON.stringify([p.id, p.edits]); app.clean(); if (!quiet) { S.cur = p.id; S.sel = new Set([p.id]); C.setE(); C.opened(); } all(); status();
      toast(again ? 'Saved' : from ? `Saved as ${p.name}, on top of the original` : `Saved to the library as ${p.name}`, 3500); return true;
    } catch (e) { fail(e); return false; } finally { busy = false; }
  }
  return X;
}
