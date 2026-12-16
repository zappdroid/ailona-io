// Document state, assets and undo/redo history.
// Coordinates: every object lives in its page's *base space* — PDF points, origin at the
// top-left of the page's crop box with the page unrotated (y grows downward).
export const uid = (p = 'o') => p + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);

export const S = {
  name: 'Untitled.pdf',
  sources: new Map(),   // id -> { id, name, bytes, pdf (pdf.js proxy), primary, encrypted }
  assets: new Map(),    // id -> { id, mime, bytes, url, w, h }
  formWidgets: [],      // existing AcroForm widgets of the primary source (static)
  doc: {
    pages: [],          // { id, src|null, idx, rot, w, h, view:[x0,y0,x1,y1], baseRot }
    objects: [],        // { id, page, type, x, y, w, h, rot, ... }
    fields: {},         // existing form values: name -> value
    meta: { title: '', author: '', subject: '', keywords: '' },
  },
  ui: { tool: 'select', selection: [], zoom: 1, current: 0, pageSel: [], editing: null, theme: 'dark' },
  style: {              // defaults for newly created objects (edited in Properties when nothing is selected)
    font: 'Helvetica', size: 14, color: '#16181d', bold: false, italic: false, underline: false, align: 'left', lineHeight: 1.25,
    stroke: '#e5484d', fill: '', strokeWidth: 2, opacity: 1, radius: 0,
    hlColor: '#ffe14d', markColor: '#e5484d', noteColor: '#ffc83d', whiteColor: '#ffffff',
  },
};

const listeners = new Set();
export function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit(what = {}) { listeners.forEach(fn => fn(what)); }

// ---------- history ----------
const past = [], future = [];
let lastSnap = null;
const snap = () => JSON.stringify(S.doc);
export function resetHistory() { past.length = 0; future.length = 0; lastSnap = snap(); emit({ history: true }); }
export function commit(label = '') {
  const s = snap();
  if (s === lastSnap) return false;
  past.push(lastSnap); if (past.length > 150) past.shift();
  future.length = 0; lastSnap = s;
  emit({ doc: true, history: true, label });
  return true;
}
export function undo() {
  if (!past.length) return;
  future.push(lastSnap); lastSnap = past.pop();
  S.doc = JSON.parse(lastSnap); S.ui.selection = []; S.ui.editing = null;
  emit({ doc: true, pages: true, history: true });
}
export function redo() {
  if (!future.length) return;
  past.push(lastSnap); lastSnap = future.pop();
  S.doc = JSON.parse(lastSnap); S.ui.selection = []; S.ui.editing = null;
  emit({ doc: true, pages: true, history: true });
}
export const canUndo = () => past.length > 0;
export const canRedo = () => future.length > 0;
export const isDirty = () => past.length > 0;
export const docSnap = () => lastSnap;          // current document state, to compare with the last export

// ---------- helpers ----------
export const pageById = id => S.doc.pages.find(p => p.id === id);
export const pageIndex = id => S.doc.pages.findIndex(p => p.id === id);
export const objById = id => S.doc.objects.find(o => o.id === id);
export const objsOn = pid => S.doc.objects.filter(o => o.page === pid);
export const displayRot = p => ((p.baseRot || 0) + (p.rot || 0)) % 360;
export const selected = () => S.ui.selection.map(objById).filter(Boolean);

export function addAsset(bytes, mime, w, h) {
  const id = uid('a');
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  S.assets.set(id, { id, mime, bytes, url, w, h });
  return id;
}

// Resolve page-number templates ({n}, {total}) for display and export.
export function resolveText(o) {
  if (o.type !== 'text' || !o.tpl) return o.text || '';
  const i = pageIndex(o.page);
  return o.tpl.replace(/\{n\}/g, String(i + 1 + (o.nOffset || 0))).replace(/\{total\}/g, String(S.doc.pages.length));
}
