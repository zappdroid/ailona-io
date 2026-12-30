// LumaPDF — app shell: home screen, toolbar, page sidebar, menus, shortcuts and file I/O.
import { S, on, emit, commit, undo, redo, canUndo, canRedo, isDirty, docSnap, resetHistory, uid, addAsset, pageById, pageIndex, objById, displayRot } from './state.js?v=202612301908';
import { hooks as loadHooks, filesToPages, acceptsFile, readImage, blankPage, openPdfProxy, textItems, pdfjsLib, clearTextCache } from './load.js?v=202612301908';
import * as V from './viewer.js?v=202612301908';
import { initProps, render as renderProps, forceRender as forcePropsRender, focusNote, hooks as propHooks } from './props.js?v=202612301908';
import { buildPdf, subsetPdf, renderToImages, extractText, zip, ExportError, ocrPdf, compressPdf, estimateCompress } from './export.js?v=202612301908';
import { modal, confirmBox, askPassword, menu, signatureDialog, watermarkDialog, pageNumbersDialog, splitDialog, imagesDialog, blankSizeDialog, compressDialog, compressResultDialog } from './dialogs.js?v=202612301908';
import { saveSession, loadSession, clearSession } from './session.js?v=202612301908';
import { icon, hydrateIcons } from './icons.js?v=202612301908';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const body = document.body;
loadHooks.askPassword = askPassword;

// ---------- feedback ----------
let toastT;
function toast(msg, ms = 3200) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }
async function busy(text, fn) {
  $('#busyText').textContent = text; $('#busyBar').style.width = '0'; $('#busy').hidden = false;
  try { return await fn(p => { $('#busyBar').style.width = Math.round(p * 100) + '%'; }); }
  finally { $('#busy').hidden = true; }
}
V.hooks.toast = toast; propHooks.toast = toast;

// ---------- theme ----------
function setTheme(t) {
  S.ui.theme = t; document.documentElement.dataset.theme = t;
  try { localStorage.setItem('lumapdf-theme', t); } catch {}
  ['#themeBtn', '#themeHome'].forEach(sel => { const b = $(sel); if (b) { b.innerHTML = icon(t === 'dark' ? 'sun' : 'moon'); } });
}
try { setTheme(localStorage.getItem('lumapdf-theme') || 'dark'); } catch { setTheme('dark'); }

// ---------- home ----------
const HOME_TOOLS = [
  { icon: 'text', t: 'Edit PDF', d: 'Change the original text, add text, images, shapes and whiteout.', go: 'open', tab: 'edit' },
  { icon: 'signature', t: 'Fill & sign', d: 'Fill in form fields and place your signature.', go: 'open', tab: 'edit', tool: 'signature' },
  { icon: 'send', t: 'Request signatures', d: 'Email a PDF to clients to sign, then get it back sealed with a signing record.', go: 'open', tab: 'edit', after: 'esign' },
  { icon: 'shield', t: 'Sent for signature', d: 'See who has signed, send a new link, download the sealed copy.', go: 'esignlist' },
  { icon: 'merge', t: 'Merge PDF', d: 'Combine several PDFs and images into one file.', go: 'open', tab: 'pages', multi: true },
  { icon: 'compress', t: 'Compress PDF', d: 'Make a PDF up to 95% smaller without visible quality loss.', go: 'open', tab: 'document', after: 'compress' },
  { icon: 'split', t: 'Split PDF', d: 'Break a PDF into parts by range or every N pages.', go: 'open', tab: 'pages', after: 'split' },
  { icon: 'highlight', t: 'Annotate', d: 'Highlight, underline, strike out and add sticky notes.', go: 'open', tab: 'annotate' },
  { icon: 'form', t: 'Create form', d: 'Build fillable fields: text, checkboxes, dropdowns, buttons.', go: 'open', tab: 'forms' },
  { icon: 'filein', t: 'Organize pages', d: 'Reorder, rotate, duplicate, delete and insert pages.', go: 'open', tab: 'pages' },
  { icon: 'watermark', t: 'Watermark', d: 'Stamp text or a logo across your pages.', go: 'open', tab: 'document', after: 'watermark' },
  { icon: 'hash', t: 'Page numbers', d: 'Number pages, or add headers and footers.', go: 'open', tab: 'document', after: 'pagenums' },
  { icon: 'redact', t: 'Redact', d: 'Black out confidential content so it is really removed.', go: 'open', tab: 'document', tool: 'redact' },
  { icon: 'img2', t: 'Images to PDF', d: 'Turn JPG, PNG or WebP images into a PDF.', go: 'images' },
  { icon: 'image', t: 'PDF to images', d: 'Save each page as a PNG or JPG.', go: 'open', tab: 'document', after: 'images' },
  { icon: 'textfile', t: 'PDF to text', d: 'Pull out all the text as a .txt file.', go: 'open', tab: 'document', after: 'text' },
  { icon: 'pageplus', t: 'Blank PDF', d: 'Start from an empty page and design your own.', go: 'blank' },
];
let pendingIntent = null;
function buildHome() {
  $('#toolsGrid').innerHTML = HOME_TOOLS.map((t, i) => `<button class="tcard" data-ht="${i}"><span class="ti">${icon(t.icon, 20)}</span><b>${t.t}</b><span>${t.d}</span></button>`).join('');
  $('#toolsGrid').onclick = e => {
    const b = e.target.closest('[data-ht]'); if (!b) return;
    const t = HOME_TOOLS[+b.dataset.ht];
    if (t.go === 'esignlist') return runAction('esignlist');
    pendingIntent = t;
    if (t.go === 'blank') return startBlank();
    const inp = $('#fileOpen');
    inp.accept = t.go === 'images' ? 'image/*' : 'application/pdf,.pdf,image/*';
    inp.click();
  };
  const drop = $('#drop');
  drop.onclick = e => { e.preventDefault(); pendingIntent = null; $('#fileOpen').accept = 'application/pdf,.pdf,image/*'; $('#fileOpen').click(); };
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drop.click(); } };
}
// "PDF Tools" in the editor top bar: the same tools as the home page, applied to the open document
function toolsMenu(anchor) {
  const m = $('#menu');
  m.innerHTML = `<div class="tmenu">${HOME_TOOLS.map((t, i) => `<button class="tcard sm" data-ht="${i}"><span class="ti">${icon(t.icon, 18)}</span><b>${t.t}</b><span>${t.d}</span></button>`).join('')}</div>`;
  m.classList.add('tools'); m.hidden = false;
  const r = anchor.getBoundingClientRect(), mw = m.offsetWidth;
  m.style.left = Math.max(8, Math.min(innerWidth - mw - 8, r.left)) + 'px';
  m.style.top = r.bottom + 6 + 'px';
  const close = () => { m.hidden = true; m.classList.remove('tools'); document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key, true); };
  const out = e => { if (!m.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', key, true); });
  m.onclick = e => { const b = e.target.closest('[data-ht]'); if (!b) return; close(); runTool(HOME_TOOLS[+b.dataset.ht]); };
}
// "What do you want to do?" after a file is dropped on the home screen with no tool chosen
async function pickTool(files) {
  const allImages = files.every(f => f.type.startsWith('image/'));
  const list = HOME_TOOLS.filter(t => t.go === 'open' || (t.go === 'images' && allImages));
  const name = files.length > 1 ? `${files.length} files` : files[0].name;
  const n = S.doc.pages.length;
  const i = await modal(`<h2>What do you want to do?</h2><p class="lead">${esc(name)} · ${n} page${n === 1 ? '' : 's'}</p>
    <div class="picklist" data-noenter>${list.map((t, k) => `<button class="pick" data-pk="${k}"><span class="ti">${icon(t.icon, 18)}</span><span class="tx"><b>${t.t}</b><small>${t.d}</small></span></button>`).join('')}</div>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button></div>`, {
    onOpen(m, close) { m.classList.add('wide'); m.querySelector('.picklist').onclick = e => { const b = e.target.closest('[data-pk]'); if (b) close(+b.dataset.pk); }; setTimeout(() => m.querySelector('.pick')?.focus(), 40); },
  });
  document.getElementById('modal').classList.remove('wide');
  const t = i == null ? null : list[i];
  return t && t.go === 'images' ? { ...t, tab: 'edit' } : t;
}
async function runTool(t) {
  if (t.go === 'esignlist') return runAction('esignlist');
  if (t.go === 'blank' || t.go === 'images') {
    const ok = await confirmBox(t.t, `This closes "${S.name}" and starts a new document. Download it first if you want to keep your changes.`, t.go === 'blank' ? 'New blank PDF' : 'Choose images');
    if (!ok) return;
    pendingIntent = t;
    if (t.go === 'blank') return startBlank();
    const inp = $('#fileOpen'); inp.value = ''; inp.accept = 'image/*'; inp.click(); return;
  }
  if (t.tab) setTab(t.tab);
  setTool(t.tool || 'select');
  if (t.multi) return runAction('pg-insert');
  if (t.after) runAction(t.after);
}
async function showResume() {
  const s = await loadSession();
  if (!s || !s.doc?.pages?.length) { $('#resume').hidden = true; return; }
  $('#resume').hidden = false;
  $('#resumeName').textContent = s.name;
  const mins = Math.round((Date.now() - s.savedAt) / 60000);
  $('#resumeWhen').textContent = `${s.doc.pages.length} page${s.doc.pages.length === 1 ? '' : 's'} · edited ${mins < 1 ? 'just now' : mins < 60 ? mins + ' min ago' : mins < 1440 ? Math.round(mins / 60) + ' h ago' : new Date(s.savedAt).toLocaleDateString()}`;
}

// ---------- opening documents ----------
function resetDoc() {
  S.sources.forEach(s => { try { s.pdf?.destroy(); } catch {} });
  S.assets.forEach(a => URL.revokeObjectURL(a.url));
  S.sources.clear(); S.assets.clear(); S.formWidgets = [];
  S.doc = { pages: [], objects: [], fields: {}, meta: { title: '', author: '', subject: '', keywords: '' } };
  S.name = 'Untitled.pdf';
  Object.assign(S.ui, { selection: [], editing: null, current: 0, pageSel: [], hits: [], hit: 0, tool: 'select' });
}

async function openFiles(files) {
  files = [...files].filter(acceptsFile);
  if (!files.length) { toast('Choose PDF or image files.'); return; }
  let intent = pendingIntent; pendingIntent = null;
  resetDoc();
  try {
    await busy(files.length > 1 ? `Opening ${files.length} files…` : 'Opening…', async prog => {
      const { pages, objects } = await filesToPages(files, { makePrimary: true });
      S.doc.pages = pages; S.doc.objects = objects; prog(1);
    });
  } catch (e) {
    console.error(e);
    toast(/password/i.test(String(e?.message || e?.name)) ? 'The PDF could not be opened without its password.' : 'That file could not be opened. It may be damaged or not a PDF.', 4500);
    resetDoc(); return;
  }
  if (!S.doc.pages.length) { toast('That file has no pages.'); return; }
  if (!intent) {                         // dropped or picked without a tool: ask what to do
    intent = await pickTool(files);
    if (!intent) { resetDoc(); return; }
  }
  enterEditor(intent);
  if (intent.multi && files.length === 1) setTimeout(() => runAction('pg-insert'), 400);
  const enc = [...S.sources.values()].some(s => s.encrypted);
  if (enc) toast('This PDF is password-protected: you can view it, but saving changes needs the protection removed first.', 6000);
  else if (files.length > 1) toast(`Merged ${files.length} files into ${S.doc.pages.length} pages.`);
  else if (S.formWidgets.length) toast('This PDF has form fields. Click them to fill them in.');
  ocrOffered = false;
  if (!enc) setTimeout(() => offerOcr(true), 700);
}

function startBlank() {
  resetDoc(); S.name = 'Untitled.pdf';
  S.doc.pages = [blankPage()];
  enterEditor(pendingIntent); pendingIntent = null;
}

async function resumeSession() {
  const s = await loadSession(); if (!s) return;
  resetDoc();
  try {
    await busy('Restoring your document…', async () => {
      for (const src of s.sources) {
        const { pdf } = await openPdfProxy(src.bytes);
        S.sources.set(src.id, { ...src, pdf, encrypted: false, ocrPages: new Set(src.ocrPages || []) });
      }
      for (const a of s.assets) S.assets.set(a.id, { ...a, url: URL.createObjectURL(new Blob([a.bytes], { type: a.mime })) });
      S.doc = s.doc; S.formWidgets = s.formWidgets || []; S.name = s.name;
    });
  } catch (e) { console.error(e); toast('The saved session could not be restored.'); resetDoc(); return; }
  enterEditor(null);
}

function enterEditor(intent) {
  body.dataset.view = 'editor';
  $('#docName').value = S.name;
  resetHistory();
  setTab(intent?.tab || 'edit');
  setTool(intent?.tool || 'select');
  V.rebuildPages();
  requestAnimationFrame(() => {
    V.fit('width');
    if (S.ui.zoom > 1.5) V.setZoom(1.5);
    V.scrollToPage(0);
    requestAnimationFrame(V.fitAllText);
    if (intent?.after) runAction(intent.after);
  });
  buildThumbs(); updateChrome(); renderProps();
  history.pushState({ view: 'editor' }, '', location.pathname + '#edit');
}

// ---------- leaving without exporting ----------
// Changes count as exported once they went out in any file (download, compressed, images, text, split, print).
let exportedSnap = null;
const unexported = () => body.dataset.view === 'editor' && S.doc.pages.length > 0 && isDirty() && docSnap() !== exportedSnap;
function confirmExit() {
  if (!unexported()) return Promise.resolve(true);
  return modal(`<h2>Exit without exporting?</h2><p class="lead">You haven't downloaded your changes yet. Are you sure you want to exit? (Your work stays on this device and you can resume it from the LumaPDF home screen.)</p>
    <div class="actions"><button class="ghost" data-res="cancel" autofocus>No</button><button class="primary" data-res="ok">Yes, exit</button></div>`).then(Boolean);
}
async function leaveEditor() {
  if (!(await confirmExit())) return;
  await saveNow();
  body.dataset.view = 'home'; showResume();
  history.replaceState(null, '', location.pathname);
}
window.addEventListener('popstate', () => { if (body.dataset.view === 'editor') { body.dataset.view = 'home'; saveNow(); showResume(); } });

// ---------- autosave ----------
let saveT, saving = false;
function scheduleSave() { clearTimeout(saveT); $('#saveState').textContent = 'Unsaved changes'; saveT = setTimeout(saveNow, 1500); }
async function saveNow() {
  clearTimeout(saveT);
  if (!S.doc.pages.length || saving) return;
  saving = true;
  const ok = await saveSession(S);
  saving = false;
  $('#saveState').textContent = ok ? 'Kept on this device' : '';
}

// ---------- toolbar ----------
const T = (id, label, ic, key) => ({ id, label, icon: ic || id, key });
const A = (act, label, ic) => ({ act, label, icon: ic });
const TABS = {
  edit: { label: 'Edit', items: [T('select', 'Select', 'select', 'V'), T('textsel', 'Select text', 'textsel'), '|', T('text', 'Add text', 'text', 'T'), T('edittext', 'Edit text', 'edittext', 'E'), T('image', 'Image', 'image', 'I'), T('signature', 'Sign', 'signature', 'S'), A('esign', 'Request signatures', 'send'), T('whiteout', 'Whiteout', 'whiteout', 'W'), '|', T('rect', 'Rectangle', 'rect', 'R'), T('ellipse', 'Ellipse', 'ellipse', 'O'), T('line', 'Line', 'line', 'L'), T('arrow', 'Arrow', 'arrow', 'A'), T('pen', 'Draw', 'pen', 'P'), '|', T('link', 'Link', 'link', 'K'), '|', A('ocr', 'Recognize text', 'scan')] },
  annotate: { label: 'Annotate', items: [T('select', 'Select', 'select', 'V'), T('textsel', 'Select text', 'textsel'), '|', T('highlight', 'Highlight', 'highlight', 'H'), T('underline', 'Underline', 'underline', 'U'), T('strike', 'Strikeout', 'strike', 'X'), T('note', 'Sticky note', 'note', 'N'), '|', T('pen', 'Draw', 'pen', 'P'), T('rect', 'Box', 'rect', 'R'), T('ellipse', 'Circle', 'ellipse', 'O'), T('arrow', 'Arrow', 'arrow', 'A'), T('text', 'Text', 'text', 'T')] },
  forms: { label: 'Forms', items: [T('select', 'Select', 'select', 'V'), '|', T('ftext', 'Text field', 'ftext'), T('fcheck', 'Checkbox', 'fcheck'), T('fradio', 'Radio', 'fradio'), T('fdrop', 'Dropdown', 'fdrop'), T('flist', 'List box', 'flist'), T('fsubmit', 'Submit', 'fsubmit'), T('freset', 'Reset', 'freset'), '|', A('download-flat', 'Flatten & save', 'download')] },
  pages: { label: 'Pages', items: [A('pg-blank', 'Blank page', 'pageplus'), A('pg-insert', 'Insert file', 'filein'), '|', A('pg-rotl', 'Rotate left', 'rotl'), A('pg-rotr', 'Rotate right', 'rotr'), A('pg-up', 'Move up', 'up'), A('pg-down', 'Move down', 'down'), A('pg-dup', 'Duplicate', 'copy'), A('pg-delete', 'Delete', 'trash'), '|', A('pg-extract', 'Extract', 'extract'), A('split', 'Split', 'split')] },
  document: { label: 'Document', items: [A('watermark', 'Watermark', 'watermark'), A('pagenums', 'Page numbers', 'hash'), T('redact', 'Redact', 'redact', 'D'), '|', A('pg-insert', 'Merge file', 'merge'), A('split', 'Split', 'split'), A('compress', 'Compress', 'compress'), '|', A('ocr', 'Recognize text', 'scan'), A('images', 'To images', 'img2'), A('text', 'To text', 'textfile'), A('info', 'Properties', 'info')] },
};
const KEY_TOOLS = {};
Object.values(TABS).forEach(t => t.items.forEach(it => { if (it.key) KEY_TOOLS[it.key.toLowerCase()] = it.id; }));
let tab = 'edit';
function setTab(t) {
  tab = t;
  $('#toolTabs').innerHTML = Object.entries(TABS).map(([k, v]) => `<button class="tab ${k === t ? 'on' : ''}" role="tab" data-tab="${k}">${v.label}</button>`).join('');
  $('#toolRow').innerHTML = TABS[t].items.map(it => it === '|' ? '<span class="vsep"></span>'
    : it.id ? `<button class="tool ${S.ui.tool === it.id ? 'on' : ''}" data-tool="${it.id}" title="${it.label}${it.key ? ' (' + it.key + ')' : ''}">${icon(it.icon, 20)}<span>${it.label}</span></button>`
      : `<button class="tool" data-act="${it.act}" title="${it.label}">${icon(it.icon, 20)}<span>${it.label}</span></button>`).join('');
}
const HINTS = { select: 'Click any text to edit it. Drag to move or select.', textsel: 'Drag over the page to select text, then Ctrl+C.', text: 'Click on a page to type.', edittext: 'Click any line of the PDF to rewrite it.', image: 'Click where the image should go.', signature: 'Click where your signature should go.', whiteout: 'Drag to cover content.', redact: 'Drag over content to remove it permanently on download.', highlight: 'Drag over text to highlight.', underline: 'Drag over text to underline.', strike: 'Drag over text to strike out.', note: 'Click to add a sticky note.', link: 'Drag over the clickable area.', pen: 'Draw freehand.', line: 'Drag to draw. Shift snaps to 45°.', arrow: 'Drag to draw. Shift snaps to 45°.', rect: 'Drag to draw a rectangle.', ellipse: 'Drag to draw an ellipse.' };
function setTool(t) {
  if (S.ui.editing) V.stopEditing();
  S.ui.tool = t;
  body.className = body.className.replace(/\btool-\S+/g, '').trim() + ' tool-' + t;
  document.querySelectorAll('.tool[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
  $('#hint').textContent = HINTS[t] || (t.startsWith('f') ? 'Drag or click on a page to place the field.' : '');
  if (t !== 'select' && S.ui.selection.length) V.select([]);
  renderProps();
}
const STICKY = new Set(['highlight', 'underline', 'strike', 'pen', 'redact', 'whiteout']);
V.hooks.afterCreate = (o, keep) => { if (!keep && !STICKY.has(S.ui.tool) && !S.ui.tool.startsWith('f')) setTool('select'); else if (S.ui.tool.startsWith('f')) setTool('select'); forcePropsRender(); };

// image + signature placement
function pickImage() {
  return new Promise(res => {
    const inp = $('#fileImage'); inp.value = '';
    inp.onchange = () => res(inp.files[0] || null);
    inp.click();
  });
}
async function placeImageAt(page, pt, im, type = 'image', maxW = 0.4) {
  const assetId = addAsset(im.bytes, im.mime, im.w, im.h);
  const R = displayRot(page); const dispW = R % 180 ? page.h : page.w;
  let w = Math.min(im.w * 0.75, dispW * maxW); let h = w * im.h / im.w;
  const up = (360 - R) % 360;
  V.createAt(page, pt, { type, asset: assetId, w, h, rot: up }, true);
}
V.hooks.onCreateImage = async (page, pt) => {
  const f = await pickImage(); if (!f) return;
  try { await placeImageAt(page, pt, await readImage(f)); } catch { toast('That image could not be read.'); }
};
V.hooks.onCreateSignature = async (page, pt) => {
  const r = await signatureDialog(); if (!r) return;
  let im;
  if (r.file) im = await readImage(r.file);
  else { const blob = await new Promise(x => r.canvas.toBlob(x, 'image/png')); im = { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png', w: r.canvas.width, h: r.canvas.height }; }
  await placeImageAt(page, pt, im, 'signature', 0.3);
};
propHooks.replaceImage = async o => {
  const f = await pickImage(); if (!f) return;
  const im = await readImage(f);
  o.asset = addAsset(im.bytes, im.mime, im.w, im.h); o.h = o.w * im.h / im.w;
  commit('Replace image'); V.refreshObjects(); forcePropsRender();
};

// ---------- thumbnails ----------
const thumbKey = new Map();
let thumbIO;
function buildThumbs() {
  const box = $('#thumbs');
  if (!thumbIO) thumbIO = new IntersectionObserver(es => es.forEach(e => e.isIntersecting && drawThumb(e.target)), { root: box, rootMargin: '300px' });
  const ids = new Set(S.doc.pages.map(p => p.id));
  box.querySelectorAll('.thumb').forEach(t => { if (!ids.has(t.dataset.id)) { thumbIO.unobserve(t); t.remove(); } });
  S.doc.pages.forEach((p, i) => {
    let t = box.querySelector(`.thumb[data-id="${p.id}"]`);
    if (!t) { t = document.createElement('div'); t.className = 'thumb'; t.dataset.id = p.id; t.draggable = true; t.innerHTML = '<canvas></canvas><span></span>'; thumbIO.observe(t); }
    if (box.children[i] !== t) box.insertBefore(t, box.children[i] || null);
    t.querySelector('span').textContent = i + 1;
    t.classList.toggle('cur', i === S.ui.current);
    t.classList.toggle('sel', S.ui.pageSel.includes(p.id));
    const key = `${p.src}:${p.idx}:${displayRot(p)}`;
    if (thumbKey.get(p.id) !== key) { thumbKey.delete(p.id); sizeThumb(t, p); if (isVisibleIn(t, box)) drawThumb(t); }
  });
  $('#pageCount').textContent = `${S.doc.pages.length}`;
  $('#pageTotal').textContent = `/ ${S.doc.pages.length}`;
}
const isVisibleIn = (el, root) => { const a = el.getBoundingClientRect(), b = root.getBoundingClientRect(); return a.bottom > b.top - 300 && a.top < b.bottom + 300; };
function sizeThumb(t, p) {
  const R = displayRot(p); const w = R % 180 ? p.h : p.w, h = R % 180 ? p.w : p.h;
  const W = 132, H = Math.round(W * h / w);
  const c = t.querySelector('canvas'); c.style.width = W + 'px'; c.style.height = H + 'px';
}
async function drawThumb(t) {
  const p = pageById(t.dataset.id); if (!p) return;
  const key = `${p.src}:${p.idx}:${displayRot(p)}`;
  if (thumbKey.get(p.id) === key) return;
  thumbKey.set(p.id, key);
  const c = t.querySelector('canvas'); sizeThumb(t, p);
  const R = displayRot(p); const w = R % 180 ? p.h : p.w;
  const scale = 132 * 2 / w;
  if (!p.src) {
    c.width = Math.round(132 * 2); c.height = Math.round(c.width * (R % 180 ? p.w : p.h) / w);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    const img = S.doc.objects.find(o => o.page === p.id && o.type === 'image');
    const a = img && S.assets.get(img.asset);
    if (a) { const im = new Image(); im.src = a.url; await im.decode().catch(() => {}); x.save(); x.translate(c.width / 2, c.height / 2); x.rotate(R * Math.PI / 180); x.scale(scale, scale); x.translate(-p.w / 2, -p.h / 2); x.drawImage(im, img.x, img.y, img.w, img.h); x.restore(); }
    return;
  }
  try {
    const pg = await S.sources.get(p.src).pdf.getPage(p.idx + 1);
    const vp = pg.getViewport({ scale, rotation: R });
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  } catch { thumbKey.delete(p.id); }
}
function initThumbs() {
  const box = $('#thumbs'); let dragIds = null;
  box.addEventListener('click', e => {
    const t = e.target.closest('.thumb'); if (!t) return;
    const id = t.dataset.id, i = pageIndex(id);
    if (e.shiftKey && S.ui.pageSel.length) {
      const a = pageIndex(S.ui.pageSel[S.ui.pageSel.length - 1]); const [lo, hi] = a < i ? [a, i] : [i, a];
      S.ui.pageSel = S.doc.pages.slice(lo, hi + 1).map(p => p.id);
    } else if (e.ctrlKey || e.metaKey) S.ui.pageSel = S.ui.pageSel.includes(id) ? S.ui.pageSel.filter(x => x !== id) : [...S.ui.pageSel, id];
    else S.ui.pageSel = [id];
    V.scrollToPage(i); buildThumbs();
    if (matchMedia('(max-width: 900px)').matches) body.classList.remove('show-side');
  });
  box.addEventListener('dragstart', e => {
    const t = e.target.closest('.thumb'); if (!t) return;
    dragIds = S.ui.pageSel.includes(t.dataset.id) ? [...S.ui.pageSel] : [t.dataset.id];
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'pages');
  });
  const clear = () => box.querySelectorAll('.drop-before,.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
  box.addEventListener('dragover', e => {
    if (!dragIds) return; e.preventDefault();
    const t = e.target.closest('.thumb'); clear(); if (!t) return;
    const r = t.getBoundingClientRect(); t.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
  });
  box.addEventListener('dragleave', e => { if (!box.contains(e.relatedTarget)) clear(); });
  box.addEventListener('drop', e => {
    if (!dragIds) return; e.preventDefault();
    const t = box.querySelector('.drop-before,.drop-after'); clear();
    if (t && !dragIds.includes(t.dataset.id)) {
      const after = t.classList.contains('drop-after');
      const moving = S.doc.pages.filter(p => dragIds.includes(p.id));
      const rest = S.doc.pages.filter(p => !dragIds.includes(p.id));
      let at = rest.findIndex(p => p.id === t.dataset.id) + (after ? 1 : 0);
      rest.splice(at, 0, ...moving); S.doc.pages = rest;
      commit('Reorder pages'); emit({ pages: true });
    }
    dragIds = null;
  });
  box.addEventListener('dragend', () => { dragIds = null; clear(); });
}

// ---------- page operations ----------
const targetPages = () => S.ui.pageSel.length ? S.doc.pages.filter(p => S.ui.pageSel.includes(p.id)) : [S.doc.pages[S.ui.current]].filter(Boolean);
function rotatePages(d) { targetPages().forEach(p => p.rot = ((p.rot || 0) + d + 360) % 360); commit('Rotate page'); emit({ pages: true }); }
async function deletePages() {
  const del = targetPages();
  if (del.length >= S.doc.pages.length) { toast('A PDF needs at least one page.'); return; }
  if (del.length > 1 && !(await confirmBox(`Delete ${del.length} pages?`, 'You can undo this with Ctrl+Z.', 'Delete', true))) return;
  const ids = new Set(del.map(p => p.id));
  S.doc.pages = S.doc.pages.filter(p => !ids.has(p.id));
  S.doc.objects = S.doc.objects.filter(o => !ids.has(o.page));
  S.ui.pageSel = []; S.ui.current = Math.min(S.ui.current, S.doc.pages.length - 1);
  commit('Delete pages'); emit({ pages: true });
}
function duplicatePages() {
  const list = targetPages(); let last = null;
  for (const p of list) {
    const np = { ...structuredClone(p), id: uid('p') };
    const map = new Map();
    const objs = S.doc.objects.filter(o => o.page === p.id).map(o => { const c = { ...structuredClone(o), id: uid(), page: np.id }; map.set(o.id, c.id); return c; });
    objs.forEach(o => { if (o.cover) o.cover = map.get(o.cover); if (o.type === 'field') o.name = V.uniqueFieldName(o.name); });
    const at = pageIndex(p.id) + 1;
    S.doc.pages.splice(at, 0, np); S.doc.objects.push(...objs); last = at;
  }
  commit('Duplicate pages'); emit({ pages: true });
  if (last != null) setTimeout(() => V.scrollToPage(last), 50);
}
function movePages(d) {
  const list = targetPages(); if (!list.length) return;
  const ids = new Set(list.map(p => p.id));
  const arr = S.doc.pages;
  const order = d < 0 ? arr.map((_, i) => i) : arr.map((_, i) => arr.length - 1 - i);
  for (const i of order) {
    if (!ids.has(arr[i].id)) continue;
    const j = i + d; if (j < 0 || j >= arr.length || ids.has(arr[j].id)) continue;
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  commit('Move pages'); emit({ pages: true });
  setTimeout(() => V.scrollToPage(pageIndex(list[0].id)), 30);
}
async function insertBlank() {
  const v = await blankSizeDialog(); if (!v) return;
  const cur = S.doc.pages[S.ui.current];
  const R = cur ? displayRot(cur) : 0;
  const sizes = { a4: [595.28, 841.89], a4l: [841.89, 595.28], letter: [612, 792], letterl: [792, 612], same: cur ? (R % 180 ? [cur.h, cur.w] : [cur.w, cur.h]) : [595.28, 841.89] };
  const p = blankPage(...sizes[v]);
  S.doc.pages.splice(S.ui.current + 1, 0, p);
  commit('Insert page'); emit({ pages: true });
  setTimeout(() => V.scrollToPage(S.ui.current + 1), 50);
}
async function insertFiles(files) {
  files = [...files].filter(acceptsFile); if (!files.length) return;
  const hasPrimary = [...S.sources.values()].some(s => s.primary);
  try {
    const { pages, objects } = await busy('Adding pages…', () => filesToPages(files, { makePrimary: !hasPrimary }));
    const at = S.doc.pages.length ? S.ui.current + 1 : 0;
    S.doc.pages.splice(at, 0, ...pages); S.doc.objects.push(...objects);
    commit('Insert file'); emit({ pages: true });
    toast(`Added ${pages.length} page${pages.length === 1 ? '' : 's'}.`);
    setTimeout(() => V.scrollToPage(at), 60);
  } catch (e) { console.error(e); toast('That file could not be added.'); }
}

// ---------- output ----------
const safeName = (ext = '.pdf', suffix = '') => {
  const base = ($('#docName').value || S.name || 'document').replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'document';
  return base + suffix + ext;
};
function saveBlob(bytes, name, type) {
  exportedSnap = docSnap();
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function build(opts = {}) {
  if (S.ui.editing) V.stopEditing();
  let info = null;
  try {
    const bytes = await busy('Building your PDF…', prog => buildPdf({ ...opts, onProgress: prog, onInfo: i => { info = i; } }));
    if (info && info.failed.size) toast('The text-editing server could not be reached, so edited lines were covered and retyped instead. Try again in a moment for a true edit.', 7000);
    else if (info && info.missed) toast(`${info.missed} edited line${info.missed === 1 ? '' : 's'} could not be matched in the original and ${info.missed === 1 ? 'was' : 'were'} left as is.`, 6000);
    return bytes;
  }
  catch (e) { console.error(e); toast(e instanceof ExportError ? e.message : 'Something went wrong while building the PDF. Your edits are safe; try again.', 6000); return null; }
}
async function download(opts) {
  const bytes = await build(opts); if (!bytes) return;
  saveBlob(bytes, safeName('.pdf', opts?.flattenForms ? ' (flattened)' : ''), 'application/pdf');
  toast(S.doc.objects.some(o => o.type === 'redact') ? 'Downloaded. Redacted pages were rebuilt as images, so the hidden content is gone.' : 'Downloaded.');
}
async function printDoc() {
  const bytes = await build(); if (!bytes) return;
  exportedSnap = docSnap();
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; f.src = url;
  document.body.appendChild(f);
  f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch { window.open(url, '_blank'); } setTimeout(() => { f.remove(); URL.revokeObjectURL(url); }, 60000); };
}
async function doSplit() {
  const groups = await splitDialog(); if (!groups) return;
  const bytes = await build(); if (!bytes) return;
  const parts = await busy('Splitting…', async prog => { const out = []; for (let i = 0; i < groups.length; i++) { out.push(await subsetPdf(bytes, groups[i])); prog((i + 1) / groups.length); } return out; });
  if (parts.length === 1) saveBlob(parts[0], safeName('.pdf', ` pages ${label(groups[0])}`), 'application/pdf');
  else saveBlob(zip(parts.map((b, i) => ({ name: safeName('.pdf', ` part ${i + 1} (pages ${label(groups[i])})`), bytes: b }))), safeName('.zip', ' split'), 'application/zip');
  toast(`Saved ${parts.length} PDF${parts.length === 1 ? '' : 's'}.`);
}
async function doCompress() {
  const bytes = await build(); if (!bytes) return;
  const o = await compressDialog(bytes.length, estimateCompress(bytes)); if (!o) return;
  let res;
  try { res = await busy('Compressing…', () => compressPdf(bytes, o)); }
  catch (e) { toast(e.message || 'Compression failed. Try again in a moment.', 6000); return; }
  const ok = await compressResultDialog(bytes.length, res.bytes.length, res.info, o.target);
  if (ok) { saveBlob(res.bytes, safeName('.pdf', ' (compressed)'), 'application/pdf'); toast('Downloaded.'); }
}
const label = g => g.length === 1 ? `${g[0] + 1}` : `${g[0] + 1}-${g[g.length - 1] + 1}`;
async function extractPages() {
  const list = targetPages(); const idx = list.map(p => pageIndex(p.id)).sort((a, b) => a - b);
  const bytes = await build(); if (!bytes) return;
  const out = await subsetPdf(bytes, idx);
  saveBlob(out, safeName('.pdf', ` page${idx.length > 1 ? 's' : ''} ${idx.map(i => i + 1).join(',')}`), 'application/pdf');
}
async function toImages() {
  const o = await imagesDialog(); if (!o) return;
  const bytes = await build(); if (!bytes) return;
  const imgs = await busy('Rendering pages…', prog => renderToImages(bytes, o, prog));
  const ext = o.format === 'jpg' ? '.jpg' : '.png';
  if (imgs.length === 1) saveBlob(imgs[0].bytes, safeName(ext, ` page ${imgs[0].index + 1}`), o.format === 'jpg' ? 'image/jpeg' : 'image/png');
  else saveBlob(zip(imgs.map(im => ({ name: safeName(ext, ` page ${String(im.index + 1).padStart(3, '0')}`), bytes: im.bytes }))), safeName('.zip', ' images'), 'application/zip');
}
async function toText() {
  const bytes = await build(); if (!bytes) return;
  const txt = await busy('Extracting text…', () => extractText(bytes));
  if (!txt.replace(/--- Page \d+ ---/g, '').trim()) { toast('No text found. This looks like a scanned PDF, which needs OCR (coming with the server tools).', 6000); return; }
  saveBlob(new TextEncoder().encode(txt), safeName('.txt'), 'text/plain');
}

// ---------- search ----------
let searchT;
async function runSearch(q) {
  S.ui.hits = []; S.ui.hit = 0; q = q.trim().toLowerCase();
  if (q.length < 2) { $('#searchCount').textContent = ''; V.refreshObjects(); return; }
  for (const p of S.doc.pages) {
    for (const it of await textItems(p)) {
      if (!it.upright) continue;
      const s = it.str.toLowerCase(); let k = s.indexOf(q);
      while (k >= 0) { S.ui.hits.push({ page: p.id, x: it.x + it.w * k / s.length, y: it.y, w: Math.max(2, it.w * q.length / s.length), h: it.h }); k = s.indexOf(q, k + q.length); }
    }
  }
  $('#searchCount').textContent = S.ui.hits.length ? `1 / ${S.ui.hits.length}` : 'No results';
  V.refreshObjects(); if (S.ui.hits.length) gotoHit(0);
}
function gotoHit(i) {
  const n = S.ui.hits.length; if (!n) return;
  S.ui.hit = (i + n) % n; const h = S.ui.hits[S.ui.hit];
  $('#searchCount').textContent = `${S.ui.hit + 1} / ${n}`;
  V.refreshObjects();
  const el = document.querySelector(`.page[data-id="${h.page}"] .hit.cur`);
  if (el) el.scrollIntoView({ block: 'center', inline: 'nearest' });
}
function openSearch() { $('#searchbar').hidden = false; $('#searchInput').focus(); $('#searchInput').select(); }
function closeSearch() { $('#searchbar').hidden = true; S.ui.hits = []; V.refreshObjects(); }

// ---------- OCR: scanned pages become real, selectable and editable text ----------
const isImagePage = p => !p.src && S.doc.objects.some(o => o.page === p.id && o.type === 'image' && o.w >= p.w * 0.9 && o.h >= p.h * 0.9);
async function textlessPages(limit = 400) {
  const out = [];
  for (const p of S.doc.pages.slice(0, limit)) {
    if (p.src) { const src = S.sources.get(p.src); if (!src) return [];        // document was closed meanwhile
      if (src.encrypted || src.ocrPages?.has(p.idx)) continue; if (!(await textItems(p)).length) out.push(p); }
    else if (isImagePage(p)) out.push(p);
  }
  return out;
}
let ocrOffered = false;
async function offerOcr(auto) {
  let pages = await textlessPages(auto ? 20 : 400);
  if (auto && body.dataset.view !== 'editor') return;
  if (!pages.length) { if (!auto) toast('Every page already has real text. Click any line to edit it.'); return; }
  if (auto && ocrOffered) return;
  ocrOffered = true;
  const all = S.doc.pages.length;
  const lang = await modal(`<h2>${pages.length === all ? 'This PDF is a scan' : 'Some pages are scans'}</h2>
    <p class="lead">${auto && all > 20 ? 'Pages in this document are' : `${pages.length} of ${all} page${all === 1 ? '' : 's'} ${pages.length === 1 ? 'is' : 'are'}`} images with no real text, so nothing there can be selected, highlighted, searched or edited yet. Text recognition (OCR) reads the words and turns them into editable text.</p>
    <label class="f">Language of the document<select id="ocrLang" autofocus>
      <option value="eng+spa">English + Spanish</option><option value="eng">English</option><option value="spa">Spanish</option>
      <option value="eng+ara">English + Arabic</option><option value="ara">Arabic</option><option value="eng+fra">English + French</option><option value="eng+deu">English + German</option>
    </select></label>
    <p class="muted" style="font-size:12.5px;margin:0">This step runs on the LumaPDF server. The file is processed in memory and not stored.</p>
    <div class="actions"><button class="ghost" data-res="cancel">Not now</button><button class="primary" data-res="ok">Recognize text</button></div>`,
  { onSubmit: m => m.querySelector('#ocrLang').value });
  if (!lang) return;
  if (auto && S.doc.pages.length > 20) pages = await textlessPages();
  runOcr(pages, lang);
}
loadHooks.onNoText = null;
V.hooks.onNoText = () => offerOcr(false);

// image pages (opened from JPG/PNG) first become one PDF so the server can read them
async function imagePagesToSource(pages) {
  const imgs = pages.filter(p => !p.src);
  if (!imgs.length) return;
  const { PDFDocument } = await import('../vendor/pdf-lib.esm.min.js?v=202612301908');
  const doc = await PDFDocument.create();
  for (const p of imgs) {
    const o = S.doc.objects.find(q => q.page === p.id && q.type === 'image' && q.w >= p.w * 0.9);
    const a = S.assets.get(o.asset);
    const im = a.mime === 'image/png' ? await doc.embedPng(a.bytes) : await doc.embedJpg(a.bytes);
    const pg = doc.addPage([p.w, p.h]);
    pg.drawImage(im, { x: o.x, y: p.h - o.y - o.h, width: o.w, height: o.h });
  }
  const bytes = await doc.save();
  const id = uid('s');
  const { pdf } = await openPdfProxy(bytes, false);
  S.sources.set(id, { id, name: 'Scanned images', bytes, pdf, primary: false, encrypted: false, ocrPages: new Set() });
  imgs.forEach((p, k) => {
    const o = S.doc.objects.find(q => q.page === p.id && q.type === 'image' && q.w >= p.w * 0.9);
    S.doc.objects = S.doc.objects.filter(q => q !== o);
    Object.assign(p, { src: id, idx: k, view: [0, 0, p.w, p.h], baseRot: 0 });
  });
  commit('Prepare images for text recognition');
}

async function runOcr(pages, lang) {
  let total = 0;
  try {
    await busy('Recognizing text…', async prog => {
      await imagePagesToSource(pages);
      const bySrc = new Map();
      for (const p of pages) { const pg = pageById(p.id) || p; if (!pg.src) continue; const l = bySrc.get(pg.src) || []; if (!l.includes(pg.idx)) l.push(pg.idx); bySrc.set(pg.src, l); }
      let k = 0;
      for (const [id, idxs] of bySrc) {
        const src = S.sources.get(id);
        const { bytes, pages: done } = await ocrPdf(src.bytes, idxs, lang);
        const { pdf } = await openPdfProxy(bytes, false);
        try { src.pdf.destroy(); } catch {}
        Object.assign(src, { bytes, pdf });
        const got = done.length ? done : idxs;     // header missing (proxy): the server only skips pages that already had text
        src.ocrPages = new Set([...(src.ocrPages || []), ...got]);
        clearTextCache(id); total += got.length;
        prog(++k / bySrc.size);
      }
    });
  } catch (e) { console.error(e); toast(String(e.message || e).includes('fetch') ? 'The text-recognition server could not be reached. Try again in a moment.' : e.message, 6000); return; }
  V.invalidateRenders(); V.rebuildPages(); buildThumbs(); saveNow();
  toast(total ? `Text recognized on ${total} page${total === 1 ? '' : 's'}. Click any line to edit it, or drag over text to highlight.` : 'No readable text was found on those pages.', 6000);
}

// ---------- actions ----------
async function runAction(act, el) {
  switch (act) {
    case 'open': pendingIntent = null; $('#fileOpen').accept = 'application/pdf,.pdf,image/*'; $('#fileOpen').click(); break;
    case 'resume': resumeSession(); break;
    case 'discard': await clearSession(); showResume(); break;
    case 'home': leaveEditor(); break;
    case 'undo': undo(); break;
    case 'redo': redo(); break;
    case 'zoomin': V.setZoom(S.ui.zoom * 1.2); break;
    case 'zoomout': V.setZoom(S.ui.zoom / 1.2); break;
    case 'fitwidth': V.fit('width'); break;
    case 'fitpage': V.fit('page'); break;
    case 'zoommenu': menu(el, [50, 75, 100, 125, 150, 200, 300].map(z => ({ label: z + '%', run: () => V.setZoom(z / 100) })).concat(['-', { label: 'Fit width', icon: 'fitw', run: () => V.fit('width') }, { label: 'Fit page', icon: 'fitp', run: () => V.fit('page') }])); break;
    case 'pdftools': toolsMenu(el); break;
    case 'new': leaveEditor(); break;
    case 'search': $('#searchbar').hidden ? openSearch() : closeSearch(); break;
    case 'search-next': gotoHit(S.ui.hit + 1); break;
    case 'search-prev': gotoHit(S.ui.hit - 1); break;
    case 'search-close': closeSearch(); break;
    case 'theme': case 'themeHome': setTheme(S.ui.theme === 'dark' ? 'light' : 'dark'); break;
    case 'print': printDoc(); break;
    case 'download': download(); break;
    case 'download-flat': download({ flattenForms: true }); break;
    case 'dlmenu': menu(el, [
      { label: 'Download PDF', icon: 'download', hint: 'Ctrl+S', run: () => download() },
      { label: 'Download with forms flattened', icon: 'form', run: () => download({ flattenForms: true }) },
      { label: 'Download compressed…', icon: 'compress', run: doCompress },
      '-',
      { label: 'Pages as images…', icon: 'img2', run: toImages },
      { label: 'Text only (.txt)', icon: 'textfile', run: toText },
      { label: 'Split into several PDFs…', icon: 'split', run: doSplit },
      '-',
      { label: 'Print', icon: 'print', run: printDoc },
    ]); break;
    case 'prev': V.scrollToPage(Math.max(0, S.ui.current - 1)); break;
    case 'next': V.scrollToPage(Math.min(S.doc.pages.length - 1, S.ui.current + 1)); break;
    case 'toggle-side': matchMedia('(max-width: 900px)').matches ? body.classList.toggle('show-side') : body.classList.toggle('no-side'); break;
    case 'toggle-props': matchMedia('(max-width: 900px)').matches ? body.classList.toggle('show-props') : body.classList.toggle('no-props'); break;
    case 'pg-rotl': rotatePages(-90); break;
    case 'pg-rotr': rotatePages(90); break;
    case 'pg-delete': deletePages(); break;
    case 'pg-dup': duplicatePages(); break;
    case 'pg-up': movePages(-1); break;
    case 'pg-down': movePages(1); break;
    case 'pg-blank': insertBlank(); break;
    case 'pg-insert': $('#fileAdd').value = ''; $('#fileAdd').click(); break;
    case 'esign': { const b = await build({ flattenForms: true }); if (b) (await import('./esign.js?v=202612301908')).openSend(b, safeName(), toast); break; }
    case 'esignlist': (await import('./esign.js?v=202612301908')).openList(toast); break;
    case 'pg-extract': extractPages(); break;
    case 'split': doSplit(); break;
    case 'watermark': await watermarkDialog(async f => { const im = await readImage(f); return { ...im, assetId: addAsset(im.bytes, im.mime, im.w, im.h) }; }); break;
    case 'pagenums': await pageNumbersDialog(); requestAnimationFrame(V.fitAllText); break;
    case 'images': toImages(); break;
    case 'text': toText(); break;
    case 'ocr': offerOcr(false); break;
    case 'compress': doCompress(); break;
    case 'info': setTool('select'); V.select([]); body.classList.remove('no-props'); body.classList.add('show-props'); forcePropsRender(); break;
  }
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab]'); if (t) { setTab(t.dataset.tab); return; }
  const tl = e.target.closest('[data-tool]'); if (tl) { setTool(tl.dataset.tool); return; }
  const a = e.target.closest('[data-act]');
  if (a) { if (a.tagName === 'A') e.preventDefault(); runAction(a.dataset.act, a); }
  if (e.target.closest('#themeHome')) runAction('themeHome');
});

// the ailona.io logo and its menu links leave the app: same question first
document.addEventListener('click', async e => {
  const a = e.target.closest('.ai-nav a[href]');
  if (!a || !unexported() || e.ctrlKey || e.metaKey || e.shiftKey || a.target === '_blank') return;
  e.preventDefault(); e.stopPropagation();
  if (await confirmExit()) { await saveNow(); location.href = a.href; }
}, true);

// ---------- inputs ----------
$('#fileOpen').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) openFiles(f); };
$('#fileAdd').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) insertFiles(f); };
$('#docName').addEventListener('change', e => { S.name = e.target.value.trim() || 'Untitled.pdf'; scheduleSave(); });
$('#pageInput').addEventListener('change', e => { const n = parseInt(e.target.value, 10); if (n >= 1 && n <= S.doc.pages.length) V.scrollToPage(n - 1); else updateChrome(); });
$('#searchInput').addEventListener('input', e => { clearTimeout(searchT); searchT = setTimeout(() => runSearch(e.target.value), 250); });
$('#searchInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); gotoHit(S.ui.hit + (e.shiftKey ? -1 : 1)); } if (e.key === 'Escape') closeSearch(); });

// drag & drop files
let dragDepth = 0;
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; if (body.dataset.view === 'editor') $('#dropveil').hidden = false; else $('#drop').classList.add('over'); });
window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $('#dropveil').hidden = true; $('#drop').classList.remove('over'); } });
window.addEventListener('drop', e => {
  if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; $('#dropveil').hidden = true; $('#drop').classList.remove('over');
  const files = [...e.dataTransfer.files];
  if (body.dataset.view === 'editor') insertFiles(files); else { pendingIntent = null; openFiles(files); }
});

// paste images from the clipboard straight onto the page
window.addEventListener('paste', async e => {
  if (body.dataset.view !== 'editor' || e.target.closest('input,textarea,[contenteditable="true"],[contenteditable="plaintext-only"]')) return;
  const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
  if (file) {
    e.preventDefault(); const page = S.doc.pages[S.ui.current]; if (!page) return;
    await placeImageAt(page, { x: page.w / 2, y: page.h / 2 }, await readImage(file)); return;
  }
  if (clipboard.length) { e.preventDefault(); pasteObjects(); }
});

// ---------- keyboard ----------
let clipboard = [];
function pasteObjects() {
  const page = S.doc.pages[S.ui.current]; if (!page || !clipboard.length) return;
  const sameSource = clipboard.every(o => o.page === page.id);
  const copies = clipboard.map(o => ({ ...structuredClone(o), id: uid(), page: page.id, cover: undefined, x: o.x + (sameSource ? 14 : 0), y: o.y + (sameSource ? 14 : 0), name: o.type === 'field' ? V.uniqueFieldName(o.name) : o.name }));
  S.doc.objects.push(...copies); clipboard = copies.map(c => structuredClone(c));
  S.ui.selection = copies.map(c => c.id); commit('Paste'); V.refreshObjects(); emit({ selection: true });
}
window.addEventListener('keydown', e => {
  if (body.dataset.view !== 'editor' || !$('#modalWrap').hidden) return;
  const inField = e.target.closest('input,textarea,select,[contenteditable="true"],[contenteditable="plaintext-only"]');
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && k === 's') { e.preventDefault(); download(); return; }
  if (mod && k === 'f') { e.preventDefault(); openSearch(); return; }
  if (mod && (k === '=' || k === '+')) { e.preventDefault(); V.setZoom(S.ui.zoom * 1.2); return; }
  if (mod && k === '-') { e.preventDefault(); V.setZoom(S.ui.zoom / 1.2); return; }
  if (mod && k === '0') { e.preventDefault(); V.fit('width'); return; }
  if (inField) { if (e.key === 'Escape' && S.ui.editing) { V.stopEditing(); } return; }
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod && k === 'd') { e.preventDefault(); V.duplicateSelection(); return; }
  if (mod && k === 'a') { e.preventDefault(); const p = S.doc.pages[S.ui.current]; if (p) V.select(S.doc.objects.filter(o => o.page === p.id).map(o => o.id)); return; }
  if (mod && k === 'c') { const sel = S.ui.selection.map(objById).filter(Boolean); if (sel.length && !String(getSelection())) { clipboard = sel.map(o => structuredClone(o)); toast(`Copied ${sel.length} object${sel.length === 1 ? '' : 's'}.`, 1400); } return; }
  if (mod && k === 'x') { const sel = S.ui.selection.map(objById).filter(Boolean); if (sel.length) { clipboard = sel.map(o => structuredClone(o)); V.deleteSelection(); } return; }
  if (mod) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { if (S.ui.selection.length) { e.preventDefault(); V.deleteSelection(); } return; }
  if (e.key === 'Escape') { if (S.ui.selection.length) V.select([]); else setTool('select'); if (!$('#searchbar').hidden) closeSearch(); return; }
  if (e.key === 'Enter' && S.ui.selection.length === 1 && objById(S.ui.selection[0])?.type === 'text') { e.preventDefault(); V.startEditing(S.ui.selection[0]); return; }
  if (e.key.startsWith('Arrow') && S.ui.selection.length) {
    e.preventDefault(); const d = e.shiftKey ? 10 : 1;
    V.nudge(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0); return;
  }
  if (KEY_TOOLS[k]) {
    const id = KEY_TOOLS[k];
    const owner = Object.entries(TABS).find(([, v]) => v.items.some(it => it.id === id))[0];
    if (!TABS[tab].items.some(it => it.id === id)) setTab(owner);
    setTool(id);
  }
});
window.addEventListener('beforeunload', e => { if (body.dataset.view === 'editor' && isDirty()) { saveNow(); } });

// ---------- state → chrome ----------
function updateChrome() {
  document.querySelector('[data-act="undo"]').disabled = !canUndo();
  document.querySelector('[data-act="redo"]').disabled = !canRedo();
  $('#zoomVal').textContent = Math.round(S.ui.zoom * 100) + '%';
  if (document.activeElement !== $('#pageInput')) $('#pageInput').value = S.doc.pages.length ? S.ui.current + 1 : '';
  $('#pageTotal').textContent = `/ ${S.doc.pages.length}`;
}
on(ev => {
  if (body.dataset.view !== 'editor') return;
  if (ev.pages) { V.rebuildPages(); buildThumbs(); }
  else if (ev.doc) V.refreshObjects();
  if (ev.doc || ev.pages) { scheduleSave(); requestAnimationFrame(() => S.doc.objects.forEach(o => o.type === 'text' && o.tpl && V.fitTextHeight(o))); }
  if (ev.current) { buildThumbs(); }
  if (ev.focusProps) { body.classList.add('show-props'); body.classList.remove('no-props'); focusNote(); }
  else if (ev.selection || ev.doc || ev.pages || (ev.current && S.ui.tool === 'select' && !S.ui.selection.length)) renderProps();
  else if (ev.moving) forcePropsMove();
  updateChrome();
});
let moveRaf;
function forcePropsMove() { cancelAnimationFrame(moveRaf); moveRaf = requestAnimationFrame(() => forcePropsRender()); }

// ---------- boot ----------
hydrateIcons();
V.initViewer($('#scroll'), $('#doc'));
initProps($('#props'));
initThumbs();
buildHome();
showResume();
setTheme(S.ui.theme);
window.addEventListener('resize', () => { clearTimeout(window._rz); window._rz = setTimeout(() => body.dataset.view === 'editor' && V.rebuildPages(), 150); });
// expose a small hook for automated tests
window.__luma = { S, buildPdf, openFiles, setTool, V, commit };
