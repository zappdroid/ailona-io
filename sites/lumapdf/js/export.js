// Turns the edited document into a real PDF with pdf-lib. Nothing here is a visual mock-up:
// text, images, shapes and marks are drawn into the page content, notes and links become
// PDF annotations, form fields become AcroForm fields, and redacted pages are rebuilt from pixels.
import {
  PDFDocument, PDFPage, StandardFonts, rgb, degrees, BlendMode, LineCapStyle,
  PDFName, PDFString, PDFHexString, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList,
} from '../vendor/pdf-lib.esm.min.js?v=202612161918';
import { zipSync } from '../vendor/fflate.js?v=202612161918';
import { S, displayRot, resolveText, pageById } from './state.js?v=202612161918';
import { openPdfProxy, pdfjsLib } from './load.js?v=202612161918';
import { TEXT_PAD, FONT_METRICS, arrowHead } from './viewer.js?v=202612161918';

const hex = h => {
  if (!h) return undefined;
  const m = String(h).replace('#', '');
  const v = m.length === 3 ? m.split('').map(c => c + c).join('') : m.padEnd(6, '0');
  return rgb(parseInt(v.slice(0, 2), 16) / 255, parseInt(v.slice(2, 4), 16) / 255, parseInt(v.slice(4, 6), 16) / 255);
};
const hexArr = h => { const c = hex(h); return c ? [c.red, c.green, c.blue] : [1, 0.8, 0.2]; };
const rotV = (x, y, deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };
const norm = d => ((d % 360) + 360) % 360;

const FONT_KEYS = {
  Helvetica: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
  Times: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
  Courier: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'],
};

export class ExportError extends Error {}

// ---------- original-text edits: done on the LumaPDF server (PyMuPDF) ----------
// The server removes the original characters from the page content and writes the new text in the
// document's own font (or the closest installed match). Everything else is still done here.
const EDIT_API = '/api/pdf/edit-text';
const OCR_API = '/api/pdf/ocr';
// Ask the server to recognise text on the listed pages (0-based) of a PDF. Returns { bytes, pages }.
export async function ocrPdf(bytes, pages, language) {
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type: 'application/pdf' }), 'document.pdf');
  fd.append('pages', pages.join(','));
  fd.append('language', language);
  const r = await fetch(OCR_API, { method: 'POST', body: fd });
  if (!r.ok || !/pdf/.test(r.headers.get('content-type') || '')) {
    let msg = 'Text recognition failed (' + r.status + ').';
    try { msg = (await r.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  const done = (r.headers.get('X-LumaPDF-OCR-Pages') || '').split(',').filter(Boolean).map(Number);
  return { bytes: new Uint8Array(await r.arrayBuffer()), pages: done };
}
// Ask the server to shrink a PDF. opts = { level: 'basic' | 'recommended' | 'strong' } or { target: bytes }.
// Returns { bytes, info } where info = { dpi, quality, images, kept_original, fits }.
const COMPRESS_API = '/api/pdf/compress';
export async function compressPdf(bytes, opts) {
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type: 'application/pdf' }), 'document.pdf');
  if (opts.target) fd.append('target', String(Math.round(opts.target))); else fd.append('level', opts.level || 'recommended');
  let r;
  try { r = await fetch(COMPRESS_API, { method: 'POST', body: fd }); }
  catch { throw new Error('The compression server could not be reached. Check your connection and try again.'); }
  if (!r.ok || !/pdf/.test(r.headers.get('content-type') || '')) {
    let msg = r.status === 413 ? 'That PDF is over 60 MB, the most the server accepts.' : 'Compression failed (' + r.status + ').';
    try { msg = (await r.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  let info = {};
  try { info = JSON.parse(r.headers.get('X-LumaPDF-Compress') || '{}'); } catch {}
  return { bytes: new Uint8Array(await r.arrayBuffer()), info };
}
// Real output size of each level for this file: { size, levels: { basic, recommended, strong } } or null.
export async function estimateCompress(bytes) {
  try {
    const fd = new FormData();
    fd.append('file', new Blob([bytes], { type: 'application/pdf' }), 'document.pdf');
    const r = await fetch(COMPRESS_API + '/estimate', { method: 'POST', body: fd });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
function collectTextEdits() {
  const groups = new Map();
  for (const o of S.doc.objects) {
    if (o.type !== 'text' || !o.orig) continue;
    const p = pageById(o.page); if (!p || p.src !== o.orig.src) continue;
    const g = groups.get(o.orig.src) || new Map(); groups.set(o.orig.src, g);
    const key = o.orig.idx + ':' + o.orig.rect.join(',');
    if (g.has(key)) continue;                      // duplicated pages share one source page
    const moved = Math.abs(o.x - o.orig.x) > 0.3 || Math.abs(o.y - o.orig.y) > 0.3;
    let baseline = null;
    if (moved) {
      const s = o.size, L = s * (o.lineHeight || 1.2), m = FONT_METRICS[o.font] || FONT_METRICS.Helvetica;
      const bx = o.x + TEXT_PAD, by = o.y + TEXT_PAD + (L - (m.asc + m.desc) * s) / 2 + m.asc * s;
      baseline = [bx + p.view[0], p.view[3] - by];
    }
    g.set(key, {
      page: o.orig.idx, rect: o.orig.rect, text: o.text || '', baseline, lineHeight: o.lineHeight || 1.2, scan: !!o.orig.scan,
      size: Math.abs(o.size - o.orig.size) > 0.05 ? o.size : null,
      color: (o.color || '').toLowerCase() !== (o.orig.color || '#000000') ? o.color : null,
      font: o.font !== o.orig.family ? o.font : null,
      bold: !!o.bold !== !!o.orig.bold ? !!o.bold : null,
      italic: o.italic ? true : null,
    });
  }
  return groups;
}
async function applyTextEdits(info) {
  const out = new Map();
  for (const [src, g] of collectTextEdits()) {
    try {
      const fd = new FormData();
      fd.append('file', new Blob([S.sources.get(src).bytes], { type: 'application/pdf' }), 'document.pdf');
      fd.append('edits', JSON.stringify([...g.values()]));
      const r = await fetch(EDIT_API, { method: 'POST', body: fd });
      if (!r.ok || !/pdf/.test(r.headers.get('content-type') || '')) throw new Error('server ' + r.status);
      out.set(src, new Uint8Array(await r.arrayBuffer()));
      info.fontFallbacks += +(r.headers.get('X-LumaPDF-Fallback') || 0);
      info.missed += +(r.headers.get('X-LumaPDF-Missed') || 0);
      info.edited += g.size;
    } catch (e) { console.warn('text edit server', e); info.failed.add(src); }
  }
  return out;
}

export async function buildPdf({ flattenForms = false, onProgress = () => {}, onInfo = () => {} } = {}) {
  const pages = S.doc.pages;
  if (!pages.length) throw new ExportError('The document has no pages.');
  for (const p of pages) {
    const src = p.src && S.sources.get(p.src);
    if (src && src.encrypted) throw new ExportError('This PDF is password-protected. LumaPDF can show it, but saving changes needs the protection removed first.');
  }
  const info = { edited: 0, fontFallbacks: 0, missed: 0, failed: new Set() };
  const edited = await applyTextEdits(info);
  onInfo(info);
  const bytesOf = id => edited.get(id) || S.sources.get(id).bytes;
  const proxies = new Map();
  const proxyOf = async id => {                    // pdf.js view of the (possibly server-edited) source
    if (!edited.has(id)) return S.sources.get(id).pdf;
    if (!proxies.has(id)) proxies.set(id, (await openPdfProxy(edited.get(id), false)).pdf);
    return proxies.get(id);
  };
  const primary = [...S.sources.values()].find(s => s.primary && !s.encrypted);
  const doc = primary ? await PDFDocument.load(bytesOf(primary.id), { updateMetadata: false }) : await PDFDocument.create();
  const original = doc.getPages();
  const others = new Map();
  const otherDoc = async id => {
    if (!others.has(id)) others.set(id, await PDFDocument.load(bytesOf(id), { updateMetadata: false }));
    return others.get(id);
  };

  // 1. collect the output pages, in order
  const used = new Set(); const out = [];
  for (const p of pages) {
    let pg;
    if (primary && p.src === primary.id) {
      if (!used.has(p.idx)) { pg = original[p.idx]; used.add(p.idx); }
      else [pg] = await doc.copyPages(doc, [p.idx]);
    } else if (p.src) {
      [pg] = await doc.copyPages(await otherDoc(p.src), [p.idx]);
    } else {
      pg = PDFPage.create(doc); pg.setSize(p.w, p.h);
    }
    out.push(pg);
  }
  onProgress(0.15);

  // 2. existing fields: drop the ones whose widgets were on deleted pages, then fill values
  const form = doc.getForm();
  if (primary) {
    const keep = new Set([...used].map(i => original[i].ref.toString()));
    const annotPage = new Map();
    original.forEach(pg => (pg.node.Annots()?.asArray() || []).forEach(r => annotPage.set(r.toString(), pg.ref.toString())));
    for (const f of form.getFields()) {
      const ws = f.acroField.getWidgets();
      const alive = ws.some(w => { const pr = w.P()?.toString() || annotPage.get(doc.context.getObjectRef(w.dict)?.toString()); return pr && keep.has(pr); });
      if (ws.length && !alive) { try { form.removeField(f); } catch { /* malformed field */ } }
    }
  }

  // 3. reorder: take every page out of the tree and put back the final sequence
  while (doc.getPageCount()) doc.removePage(0);
  out.forEach((pg, i) => doc.insertPage(i, pg));

  const fonts = new Map();
  const font = async (fam, b, i) => {
    const key = FONT_KEYS[fam] ? FONT_KEYS[fam][(b ? 1 : 0) + (i ? 2 : 0)] : 'Helvetica';
    if (!fonts.has(key)) { const f = await doc.embedFont(StandardFonts[key]); fonts.set(key, { f, chars: new Set(f.getCharacterSet()) }); }
    return fonts.get(key);
  };
  const helv = await font('Helvetica');
  const clean = (s, fnt = helv) => String(s ?? '').replace(/\t/g, '    ').replace(/[\u2028\u2029]/g, '\n')
    .split('').map(ch => ch === '\n' || fnt.chars.has(ch.codePointAt(0)) ? ch : (ch.normalize('NFD')[0] && fnt.chars.has(ch.normalize('NFD').codePointAt(0)) ? ch.normalize('NFD')[0] : '?')).join('');

  if (primary) {
    for (const [name, v] of Object.entries(S.doc.fields)) {
      let f; try { f = form.getField(name); } catch { continue; }
      try {
        if (f instanceof PDFTextField) f.setText(clean(v) || undefined);
        else if (f instanceof PDFCheckBox) v ? f.check() : f.uncheck();
        else if (f instanceof PDFRadioGroup) { if (v) f.select(v); else f.clear(); }
        else if (f instanceof PDFDropdown) { if (v) f.select(v); else f.clear(); }
        else if (f instanceof PDFOptionList) { if (v && v.length) f.select(v); else f.clear(); }
      } catch (e) { console.warn('field', name, e); }
    }
  }
  onProgress(0.25);

  // 4. redaction: rebuild affected pages from pixels so the covered content is really gone
  const origins = pages.map(p => ({ x0: p.view[0], top: p.view[3] }));
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const boxes = S.doc.objects.filter(o => o.page === p.id && o.type === 'redact');
    if (!boxes.length) continue;
    const jpg = await rasterizeBase(p, boxes, p.src ? await proxyOf(p.src) : null);
    const img = await doc.embedJpg(jpg);
    const fresh = PDFPage.create(doc); fresh.setSize(p.w, p.h);
    fresh.drawImage(img, { x: 0, y: 0, width: p.w, height: p.h });
    doc.removePage(i); doc.insertPage(i, fresh);
    origins[i] = { x0: 0, top: p.h };
  }

  // 5. draw objects
  const outPages = doc.getPages();
  const images = new Map();
  const embedImage = async id => {
    if (images.has(id)) return images.get(id);
    const a = S.assets.get(id); if (!a) return null;
    const im = a.mime === 'image/png' ? await doc.embedPng(a.bytes) : await doc.embedJpg(a.bytes);
    images.set(id, im); return im;
  };
  const radioGroups = new Map();
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i], pg = outPages[i], org = origins[i];
    pg.setRotation(degrees(norm(displayRot(p))));
    for (const o of S.doc.objects.filter(o => o.page === p.id)) {
      const viaServer = o.orig ? !info.failed.has(o.orig.src) : o.editorOnly ? !S.doc.objects.some(t => t.cover === o.id && t.orig && info.failed.has(t.orig.src)) : false;
      if (viaServer) continue;                     // original-text edits were applied by the server
      try { await drawObject(doc, pg, o, org, { font, clean, embedImage, form, radioGroups, helv, outPages }); }
      catch (e) { console.warn('object failed', o.type, e); }
    }
    onProgress(0.25 + 0.65 * (i + 1) / pages.length);
  }

  // 6. metadata
  const m = S.doc.meta;
  if (m.title) doc.setTitle(m.title); if (m.author) doc.setAuthor(m.author);
  if (m.subject) doc.setSubject(m.subject);
  if (m.keywords) doc.setKeywords(m.keywords.split(/[,;]\s*/).filter(Boolean));
  doc.setProducer('LumaPDF · ailona.io'); doc.setModificationDate(new Date());
  if (!primary) { doc.setCreator('LumaPDF · ailona.io'); doc.setCreationDate(new Date()); }

  if (flattenForms) { try { form.flatten(); } catch (e) { console.warn('flatten', e); } }
  const bytes = await doc.save({ useObjectStreams: true });
  proxies.forEach(p => p.destroy());
  onProgress(1);
  return bytes;
}

async function rasterizeBase(p, boxes, pdf) {
  const scale = 2.5; // 180 dpi
  const c = document.createElement('canvas');
  c.width = Math.round(p.w * scale); c.height = Math.round(p.h * scale);
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  if (p.src) {
    const pg = await pdf.getPage(p.idx + 1);
    const vp = pg.getViewport({ scale, rotation: 0 });
    await pg.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE }).promise;
  }
  ctx.fillStyle = '#000';
  for (const b of boxes) {
    ctx.save(); ctx.translate((b.x + b.w / 2) * scale, (b.y + b.h / 2) * scale); ctx.rotate((b.rot || 0) * Math.PI / 180);
    ctx.fillRect(-b.w / 2 * scale, -b.h / 2 * scale, b.w * scale, b.h * scale); ctx.restore();
  }
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  return new Uint8Array(await blob.arrayBuffer());
}

function wrapLines(text, fnt, size, maxW) {
  const W = s => fnt.widthOfTextAtSize(s, size);
  const out = [];
  for (const para of text.split('\n')) {
    if (!para) { out.push(''); continue; }
    const toks = para.split(/(\s+)/).filter(t => t !== '');
    let line = '';
    for (let tok of toks) {
      if (W(line + tok) <= maxW || /^\s+$/.test(tok)) { line += tok; continue; }
      if (line.trim()) { out.push(line.replace(/\s+$/, '')); line = ''; }
      while (W(tok) > maxW && tok.length > 1) {            // break a word longer than the box
        let k = tok.length; while (k > 1 && W(tok.slice(0, k)) > maxW) k--;
        out.push(tok.slice(0, k)); tok = tok.slice(k);
      }
      line = tok;
    }
    out.push(line.replace(/\s+$/, ''));
  }
  return out;
}

async function drawObject(doc, pg, o, org, ctx) {
  const phi = -(o.rot || 0);
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  const M = (lx, ly) => { const [rx, ry] = rotV(lx - o.w / 2, -(ly - o.h / 2), phi); return { x: org.x0 + cx + rx, y: org.top - cy + ry }; };
  const rot = degrees(phi);
  const opacity = o.opacity ?? 1;
  const aabb = () => {
    const pts = [M(0, 0), M(o.w, 0), M(o.w, o.h), M(0, o.h)];
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  const poly = pts => 'M' + pts.map(p => `${p.x} ${-p.y}`).join(' L');

  switch (o.type) {
    case 'text': {
      const fnt = await ctx.font(o.font, o.bold, o.italic);
      const text = ctx.clean(resolveText(o), fnt);
      const s = o.size, L = s * (o.lineHeight || 1.25), m = FONT_METRICS[o.font] || FONT_METRICS.Helvetica;
      if (o.bg) { const b = M(0, o.h); pg.drawRectangle({ x: b.x, y: b.y, width: o.w, height: o.h, rotate: rot, color: hex(o.bg), opacity }); }
      const avail = o.w - TEXT_PAD * 2;
      const lines = wrapLines(text, fnt.f, s, avail + 0.5);
      lines.forEach((ln, i) => {
        const lw = fnt.f.widthOfTextAtSize(ln, s);
        const off = o.align === 'center' ? (avail - lw) / 2 : o.align === 'right' ? avail - lw : 0;
        const by = TEXT_PAD + i * L + (L - (m.asc + m.desc) * s) / 2 + m.asc * s;
        const p0 = M(TEXT_PAD + off, by);
        if (ln) pg.drawText(ln, { x: p0.x, y: p0.y, size: s, font: fnt.f, color: hex(o.color), rotate: rot, opacity });
        if (o.underline && ln) {
          const a = M(TEXT_PAD + off, by + s * 0.11), b = M(TEXT_PAD + off + lw, by + s * 0.11);
          pg.drawLine({ start: a, end: b, thickness: Math.max(0.5, s * 0.06), color: hex(o.color), opacity });
        }
      });
      break;
    }
    case 'image': case 'signature': {
      const im = await ctx.embedImage(o.asset); if (!im) break;
      const b = M(0, o.h);
      pg.drawImage(im, { x: b.x, y: b.y, width: o.w, height: o.h, rotate: rot, opacity });
      break;
    }
    case 'rect': {
      const r = Math.min(o.radius || 0, o.w / 2, o.h / 2);
      const style = { color: hex(o.fill), borderColor: hex(o.stroke), borderWidth: o.stroke ? (o.strokeWidth ?? 2) : 0, opacity, borderOpacity: opacity };
      if (r > 0) {
        const a = M(0, 0); const w = o.w, h = o.h;
        const d = `M${r} 0 H${w - r} A${r} ${r} 0 0 1 ${w} ${r} V${h - r} A${r} ${r} 0 0 1 ${w - r} ${h} H${r} A${r} ${r} 0 0 1 0 ${h - r} V${r} A${r} ${r} 0 0 1 ${r} 0 Z`;
        pg.drawSvgPath(d, { x: a.x, y: a.y, rotate: rot, ...style });
      } else {
        const b = M(0, o.h);
        pg.drawRectangle({ x: b.x, y: b.y, width: o.w, height: o.h, rotate: rot, ...style });
      }
      break;
    }
    case 'ellipse': {
      const c = M(o.w / 2, o.h / 2);
      pg.drawEllipse({ x: c.x, y: c.y, xScale: o.w / 2, yScale: o.h / 2, rotate: rot, color: hex(o.fill), borderColor: hex(o.stroke), borderWidth: o.stroke ? (o.strokeWidth ?? 2) : 0, opacity, borderOpacity: opacity });
      break;
    }
    case 'line': case 'arrow': {
      const [a, b] = o.pts.map(([px, py]) => [px * o.w, py * o.h]);
      const sw = o.strokeWidth ?? 2;
      pg.drawLine({ start: M(...a), end: M(...b), thickness: sw, color: hex(o.stroke), opacity, lineCap: LineCapStyle.Round });
      if (o.type === 'arrow') {
        const hp = arrowHead(a, b, Math.max(6, sw * 3.5)).map(p => M(...p));
        pg.drawSvgPath(poly(hp) + ' Z', { x: 0, y: 0, color: hex(o.stroke), opacity });
      }
      break;
    }
    case 'pen': {
      const pts = o.pts.map(([px, py]) => M(px * o.w, py * o.h));
      pg.drawSvgPath(poly(pts), { x: 0, y: 0, borderColor: hex(o.stroke), borderWidth: o.strokeWidth ?? 2, borderOpacity: opacity, borderLineCap: LineCapStyle.Round });
      break;
    }
    case 'highlight': {
      const b = M(0, o.h);
      pg.drawRectangle({ x: b.x, y: b.y, width: o.w, height: o.h, rotate: rot, color: hex(o.color), opacity, blendMode: BlendMode.Multiply });
      break;
    }
    case 'underline': case 'strike': {
      const t = Math.max(1, o.h * 0.08); const y = o.type === 'underline' ? o.h - t / 2 : o.h * 0.55;
      pg.drawLine({ start: M(0, y), end: M(o.w, y), thickness: t, color: hex(o.color), opacity });
      break;
    }
    case 'whiteout': {
      const b = M(0, o.h);
      pg.drawRectangle({ x: b.x, y: b.y, width: o.w, height: o.h, rotate: rot, color: hex(o.color || '#ffffff'), opacity: 1 });
      break;
    }
    case 'note': {
      const annot = doc.context.obj({
        Type: 'Annot', Subtype: 'Text', Rect: aabb(), Name: 'Comment', F: 4, Open: false,
        C: hexArr(o.color), Contents: PDFHexString.fromText(o.text || ''), T: PDFHexString.fromText(o.author || 'LumaPDF'),
      });
      pg.node.addAnnot(doc.context.register(annot));
      break;
    }
    case 'link': {
      const dict = { Type: 'Annot', Subtype: 'Link', Rect: aabb(), Border: [0, 0, 0], F: 4 };
      if (o.url) dict.A = { Type: 'Action', S: 'URI', URI: PDFString.of(/^[a-z]+:/i.test(o.url) ? o.url : 'https://' + o.url) };
      else if (o.dest && ctx.outPages[o.dest - 1]) dict.Dest = [ctx.outPages[o.dest - 1].ref, 'Fit'];
      else break;
      pg.node.addAnnot(doc.context.register(doc.context.obj(dict)));
      break;
    }
    case 'field': return drawField(doc, pg, o, M, phi, ctx);
  }
}

function drawField(doc, pg, o, M, phi, ctx) {
  const { form, helv, clean } = ctx;
  const b = M(0, o.h);
  const r90 = Math.round(norm(phi) / 90) * 90 % 360;
  const opts = { x: b.x, y: b.y, width: o.w, height: o.h, rotate: degrees(r90), textColor: hex(o.textColor || '#111111'), backgroundColor: o.bg ? hex(o.bg) : undefined, borderColor: o.border ? hex(o.border) : undefined, borderWidth: o.border ? 1 : 0, font: helv.f };
  const name = String(o.name || 'field').replace(/[.]/g, '_');
  const exists = n => { try { form.getField(n); return true; } catch { return false; } };
  let n = name, k = 2; if (o.ftype !== 'radio') while (exists(n)) n = `${name}_${k++}`;
  const flags = f => { if (o.required) f.enableRequired(); if (o.readOnly) f.enableReadOnly(); };
  switch (o.ftype) {
    case 'text': {
      const f = form.createTextField(n);
      if (o.multiline) f.enableMultiline();
      if (o.value) f.setText(clean(o.value));
      f.addToPage(pg, opts); f.setFontSize(o.fontSize || 11); flags(f); break;
    }
    case 'checkbox': { const f = form.createCheckBox(n); f.addToPage(pg, opts); if (o.value) f.check(); flags(f); break; }
    case 'radio': {
      const gname = String(o.group || 'group').replace(/[.]/g, '_');
      let g = ctx.radioGroups.get(gname);
      if (!g) { let gn = gname, j = 2; while (exists(gn)) gn = `${gname}_${j++}`; g = form.createRadioGroup(gn); ctx.radioGroups.set(gname, g); }
      const opt = clean(o.option || 'option');
      g.addOptionToPage(opt, pg, opts); if (o.value) g.select(opt); flags(g); break;
    }
    case 'dropdown': {
      const f = form.createDropdown(n); const list = (o.options || []).map(x => clean(x)).filter(Boolean);
      f.addOptions(list); if (o.value && list.includes(clean(o.value))) f.select(clean(o.value));
      f.addToPage(pg, opts); f.setFontSize(o.fontSize || 11); flags(f); break;
    }
    case 'list': {
      const f = form.createOptionList(n); const list = (o.options || []).map(x => clean(x)).filter(Boolean);
      f.addOptions(list); if (o.value && list.includes(clean(o.value))) f.select(clean(o.value));
      f.addToPage(pg, opts); f.setFontSize(o.fontSize || 11); flags(f); break;
    }
    case 'submit': case 'reset': {
      const f = form.createButton(n);
      f.addToPage(clean(o.label || (o.ftype === 'submit' ? 'Submit' : 'Reset')), pg, opts);
      const action = o.ftype === 'reset'
        ? { Type: 'Action', S: 'ResetForm' }
        : { Type: 'Action', S: 'SubmitForm', F: PDFString.of(o.url || ''), Flags: 4 };
      f.acroField.getWidgets()[0].dict.set(PDFName.of('A'), doc.context.obj(action));
      break;
    }
  }
}

// ---------- utilities built on the exported bytes (so every edit is included) ----------
export async function subsetPdf(bytes, indices) {
  const srcDoc = await PDFDocument.load(bytes);
  const out = await PDFDocument.create();
  const pages = await out.copyPages(srcDoc, indices);
  pages.forEach(p => out.addPage(p));
  out.setProducer('LumaPDF · ailona.io');
  return out.save({ useObjectStreams: true });
}

export async function renderToImages(bytes, { format = 'png', dpi = 150, indices } = {}, onProgress = () => {}) {
  const { pdf } = await openPdfProxy(bytes, false);
  const list = indices || [...Array(pdf.numPages).keys()];
  const res = [];
  for (let k = 0; k < list.length; k++) {
    const pg = await pdf.getPage(list[k] + 1);
    const vp = pg.getViewport({ scale: dpi / 72 });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const cx = c.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: cx, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE_STORAGE }).promise;
    const blob = await new Promise(r => c.toBlob(r, format === 'jpg' ? 'image/jpeg' : 'image/png', 0.92));
    res.push({ index: list[k], bytes: new Uint8Array(await blob.arrayBuffer()) });
    onProgress((k + 1) / list.length);
  }
  pdf.destroy();
  return res;
}

export async function extractText(bytes) {
  const { pdf } = await openPdfProxy(bytes, false);
  const parts = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const tc = await (await pdf.getPage(i)).getTextContent();
    let s = '', lastY = null;
    for (const it of tc.items) {
      const y = it.transform?.[5];
      if (lastY !== null && y !== undefined && Math.abs(y - lastY) > 2) s += '\n';
      s += it.str; if (it.hasEOL) s += '\n'; lastY = y;
    }
    parts.push(`--- Page ${i} ---\n${s.replace(/\n{3,}/g, '\n\n').trim()}`);
  }
  pdf.destroy();
  return parts.join('\n\n') + '\n';
}

export const zip = files => zipSync(Object.fromEntries(files.map(f => [f.name, f.bytes])), { level: 0 });
