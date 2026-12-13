// Opening files: PDFs (pdf.js for rendering, pdf-lib for form fields) and images.
import * as pdfjsLib from '../vendor/pdf.min.js?v=202612140048';
import { PDFDocument, PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList } from '../vendor/pdf-lib.esm.min.js?v=202612140048';
import { S, uid, addAsset } from './state.js?v=202612140048';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href;
export { pdfjsLib };
const VENDOR = new URL('../vendor/', import.meta.url).href;

export const hooks = { askPassword: async () => null };

export async function openPdfProxy(bytes, allowPrompt = true) {
  const task = pdfjsLib.getDocument({
    data: bytes.slice(), cMapUrl: VENDOR + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: VENDOR + 'standard_fonts/', isEvalSupported: false,
  });
  let usedPassword = false;
  task.onPassword = async (cb, reason) => {
    if (!allowPrompt) { task.destroy(); return; }
    const pw = await hooks.askPassword(reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD);
    if (pw == null) { task.destroy(); return; }
    usedPassword = true; cb(pw);
  };
  const pdf = await task.promise;
  return { pdf, usedPassword };
}

const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const isImage = f => /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(f.name);
export const acceptsFile = f => isPdf(f) || isImage(f);

export async function readImage(file) {
  const bytes0 = new Uint8Array(await file.arrayBuffer());
  let mime = file.type || (/\.png$/i.test(file.name) ? 'image/png' : 'image/jpeg');
  const blob = new Blob([bytes0], { type: mime });
  let bmp;
  if (mime === 'image/svg+xml') {
    const img = new Image(); img.src = URL.createObjectURL(blob); await img.decode();
    const c = document.createElement('canvas'); const sc = Math.max(1, 1600 / Math.max(img.naturalWidth || 800, img.naturalHeight || 800));
    c.width = Math.round((img.naturalWidth || 800) * sc); c.height = Math.round((img.naturalHeight || 800) * sc);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const png = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/png'))).arrayBuffer());
    return { bytes: png, mime: 'image/png', w: c.width, h: c.height };
  }
  bmp = await createImageBitmap(blob);
  let bytes = bytes0;
  if (mime !== 'image/png' && mime !== 'image/jpeg') {     // pdf-lib embeds PNG and JPEG only
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    bytes = new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/png'))).arrayBuffer()); mime = 'image/png';
  }
  return { bytes, mime, w: bmp.width, h: bmp.height };
}

// Add a PDF as a source; returns page entries (not yet inserted into the document).
export async function addPdfSource(bytes, name, primary) {
  const { pdf, usedPassword } = await openPdfProxy(bytes);
  const id = uid('s');
  const src = { id, name, bytes, pdf, primary, encrypted: false };
  // Probe pdf-lib: encrypted files can be viewed but not re-saved in the browser.
  try { await PDFDocument.load(bytes, { updateMetadata: false }); }
  catch (e) { src.encrypted = /encrypt/i.test(String(e && e.message)) || usedPassword; }
  S.sources.set(id, src);
  const pages = [];
  for (let i = 0; i < pdf.numPages; i++) {
    const pg = await pdf.getPage(i + 1);
    const view = pg.view.slice();
    pages.push({ id: uid('p'), src: id, idx: i, rot: 0, baseRot: pg.rotate || 0, view, w: view[2] - view[0], h: view[3] - view[1] });
  }
  if (primary && !src.encrypted) await readFormWidgets(src, pages);
  if (primary) {
    try {
      const md = await pdf.getMetadata();
      const info = md && md.info || {};
      S.doc.meta = { title: info.Title || '', author: info.Author || '', subject: info.Subject || '', keywords: info.Keywords || '' };
    } catch { /* metadata is optional */ }
  }
  return pages;
}

async function readFormWidgets(src, pages) {
  S.formWidgets = [];
  let doc;
  try { doc = await PDFDocument.load(src.bytes, { updateMetadata: false }); } catch { return; }
  const form = doc.getForm();
  const docPages = doc.getPages();
  const refIdx = new Map(docPages.map((p, i) => [p.ref.toString(), i]));
  const annotIdx = new Map();
  docPages.forEach((p, i) => {
    const annots = p.node.Annots(); if (!annots) return;
    annots.asArray().forEach(r => annotIdx.set(r.toString(), i));
  });
  let fields = [];
  try { fields = form.getFields(); } catch { return; }
  for (const f of fields) {
    let type = null;
    if (f instanceof PDFTextField) type = 'text';
    else if (f instanceof PDFCheckBox) type = 'checkbox';
    else if (f instanceof PDFRadioGroup) type = 'radio';
    else if (f instanceof PDFDropdown) type = 'dropdown';
    else if (f instanceof PDFOptionList) type = 'list';
    if (!type) continue;
    const name = f.getName();
    let options = [], value = null, multiline = false, multi = false;
    try {
      if (type === 'text') { value = f.getText() || ''; multiline = f.isMultiline(); }
      if (type === 'checkbox') value = f.isChecked();
      if (type === 'radio') { options = f.getOptions(); value = f.getSelected() || null; }
      if (type === 'dropdown') { options = f.getOptions(); value = (f.getSelected() || [])[0] || ''; }
      if (type === 'list') { options = f.getOptions(); multi = f.isMultiselect?.() || false; value = f.getSelected() || []; }
    } catch { continue; }
    S.doc.fields[name] = value;
    const widgets = f.acroField.getWidgets();
    widgets.forEach((w, wi) => {
      const r = w.getRectangle();
      const wref = doc.context.getObjectRef(w.dict);
      let pi = w.P() ? refIdx.get(w.P().toString()) : undefined;
      if (pi === undefined && wref) pi = annotIdx.get(wref.toString());
      if (pi === undefined) return;
      const pe = pages[pi]; if (!pe) return;
      let onValue = null;
      if (type === 'radio') {
        onValue = options.length === widgets.length ? options[wi] : (w.getOnValue()?.decodeText?.() ?? null);
      }
      S.formWidgets.push({
        name, type, srcIdx: pi, options, multiline, multi, onValue, readOnly: f.isReadOnly(),
        x: r.x - pe.view[0], y: pe.view[3] - (r.y + r.height), w: r.width, h: r.height,
      });
    });
  }
}

// Images become pages of their own, with the picture as an editable image object.
export async function imagePage(file) {
  const im = await readImage(file);
  const assetId = addAsset(im.bytes, im.mime, im.w, im.h);
  let w = im.w * 0.75, h = im.h * 0.75;
  const k = Math.min(1, 842 / Math.max(w, h)); w *= k; h *= k;
  const page = { id: uid('p'), src: null, idx: 0, rot: 0, baseRot: 0, view: [0, 0, w, h], w, h };
  const obj = { id: uid(), page: page.id, type: 'image', asset: assetId, x: 0, y: 0, w, h, rot: 0, opacity: 1 };
  return { page, obj };
}

export function blankPage(w = 595.28, h = 841.89) {
  return { id: uid('p'), src: null, idx: 0, rot: 0, baseRot: 0, view: [0, 0, w, h], w, h };
}

export async function filesToPages(files, { makePrimary }) {
  const pages = [], objects = [];
  let primaryTaken = !makePrimary;
  for (const f of files) {
    if (isPdf(f)) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const ps = await addPdfSource(bytes, f.name, !primaryTaken);
      if (!primaryTaken) { primaryTaken = true; S.name = f.name.replace(/\.pdf$/i, '') + '.pdf'; }
      pages.push(...ps);
    } else if (isImage(f)) {
      const { page, obj } = await imagePage(f);
      pages.push(page); objects.push(obj);
      if (!primaryTaken && S.name === 'Untitled.pdf') S.name = f.name.replace(/\.[^.]+$/, '') + '.pdf';
    }
  }
  return { pages, objects };
}

// Text items of a source page, in base space (for search and "edit existing text").
const textCache = new Map();
export const cachedTextItems = page => (page.src ? textCache.get(page.src + ':' + page.idx) : []) || null;
export function clearTextCache(srcId) { for (const k of [...textCache.keys()]) if (k.startsWith(srcId + ':')) textCache.delete(k); }
export async function textItems(page) {
  if (!page.src) return [];
  const key = page.src + ':' + page.idx;
  if (textCache.has(key)) return textCache.get(key);
  const src = S.sources.get(page.src);
  const pg = await src.pdf.getPage(page.idx + 1);
  const vp = pg.getViewport({ scale: 1, rotation: 0 });
  const tc = await pg.getTextContent();
  const items = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const t = pdfjsLib.Util.transform(vp.transform, it.transform);
    const fh = Math.hypot(t[2], t[3]);
    const upright = Math.abs(t[1]) < 1e-3 && Math.abs(t[2]) < 1e-3 && t[0] > 0;
    const style = tc.styles[it.fontName] || {};
    items.push({
      // some generators give no width: estimate it from the font size so the text can still be hit
      str: it.str, x: t[4], y: t[5] - fh, w: it.width > 0.5 ? it.width : it.str.length * fh * 0.5, h: fh * 1.15, size: fh, upright, fontName: it.fontName,
      family: /mono|courier/i.test(style.fontFamily + it.fontName) ? 'Courier' : /serif/i.test(style.fontFamily || '') && !/sans/i.test(style.fontFamily || '') ? 'Times' : 'Helvetica',
      bold: /bold|black|heavy|semibold/i.test(it.fontName + (style.fontFamily || '')),
    });
  }
  textCache.set(key, items);
  return items;
}
