// The workspace: page canvases (pdf.js), the editing layer, and every pointer interaction.
import { pdfjsLib, textItems, cachedTextItems } from './load.js?v=202612151926';
import { S, emit, commit, uid, pageById, pageIndex, objById, objsOn, displayRot, resolveText } from './state.js?v=202612151926';
import { icon } from './icons.js?v=202612151926';

let scrollEl, docEl, io;
const pageEls = new Map();      // page id -> element
const renderState = new Map();  // page id -> key of last canvas render
const textLayerState = new Map();
const visible = new Set();
export const hooks = { onCreateImage: null, onCreateSignature: null, toast: () => {}, afterCreate: () => {} };

export const FONT_CSS = {
  Helvetica: 'Helvetica, Arial, "Liberation Sans", Arimo, sans-serif',
  Times: '"Times New Roman", Times, "Liberation Serif", Tinos, serif',
  Courier: '"Courier New", Courier, "Liberation Mono", Cousine, monospace',
};
export const TEXT_PAD = 2;
// Ascent/descent (em) of the browser fonts that are metric-compatible with the PDF base-14 fonts.
// The exporter uses the same numbers so baselines land where the browser drew them.
export const FONT_METRICS = { Helvetica: { asc: 0.905, desc: 0.212 }, Times: { asc: 0.891, desc: 0.216 }, Courier: { asc: 0.833, desc: 0.300 } };
const UPRIGHT_TYPES = new Set(['text', 'image', 'note', 'field', 'signature']);
const uprightRot = page => (360 - displayRot(page)) % 360;
const rad = d => d * Math.PI / 180;
const rotV = (x, y, deg) => { const a = rad(deg), c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };

export function initViewer(scroll, docContainer) {
  scrollEl = scroll; docEl = docContainer;
  io = new IntersectionObserver(entries => {
    for (const e of entries) {
      const id = e.target.dataset.id;
      if (e.isIntersecting) { visible.add(id); renderPage(id); } else visible.delete(id);
    }
  }, { root: scrollEl, rootMargin: '900px 0px' });
  scrollEl.addEventListener('scroll', () => requestAnimationFrame(updateCurrent), { passive: true });
  docEl.addEventListener('pointerdown', onPointerDown);
  docEl.addEventListener('dblclick', onDblClick);
  docEl.addEventListener('pointermove', onHover);
  docEl.addEventListener('pointerleave', () => setHover(null));
  document.addEventListener('copy', e => {
    if (!S.ui.textSel || (document.activeElement && document.activeElement.isContentEditable)) return;
    e.clipboardData.setData('text/plain', S.ui.textSel.text); e.preventDefault(); hooks.toast('Copied.', 1200);
  });
}

// ---------- hit-testing the PDF's own text ----------
export function hitText(items, pt) {
  let best = null, bd = Infinity;
  for (const t of items || []) {
    if (!t.upright) continue;
    const pad = Math.max(1.5, t.size * 0.25);
    const dx = pt.x < t.x - pad ? t.x - pad - pt.x : pt.x > t.x + t.w + pad ? pt.x - (t.x + t.w + pad) : 0;
    const dy = pt.y < t.y - pad ? t.y - pad - pt.y : pt.y > t.y + t.h + pad ? pt.y - (t.y + t.h + pad) : 0;
    const d = dx + dy * 2;
    if (d < bd) { bd = d; best = t; }
  }
  return bd === 0 ? best : null;
}
let hoverBox = null;
function setHover(box, page) {
  if (!box) { if (hoverBox) { hoverBox.remove(); hoverBox = null; } docEl.classList.remove('over-text'); return; }
  const layer = pageEls.get(page.id)?.querySelector('.objs'); if (!layer) return;
  if (!hoverBox || hoverBox.parentElement !== layer) { hoverBox?.remove(); hoverBox = document.createElement('div'); hoverBox.className = 'hover-line'; layer.appendChild(hoverBox); }
  const z = S.ui.zoom;
  Object.assign(hoverBox.style, { left: (box.x - 2) * z + 'px', top: (box.y - 1) * z + 'px', width: (box.w + 4) * z + 'px', height: (box.h + 2) * z + 'px' });
  docEl.classList.add('over-text');
}
function onHover(e) {
  const tool = S.ui.tool;
  if (!['select', 'edittext', 'highlight', 'underline', 'strike'].includes(tool) || e.buttons) return;
  const pageNode = e.target.closest('.page');
  if (!pageNode || e.target.closest('.obj:not(.t-highlight):not(.t-underline):not(.t-strike)') || e.target.closest('.fw,.sel-bar')) return setHover(null);
  const page = pageById(pageNode.dataset.id); if (!page || !page.src) return setHover(null);
  const items = cachedTextItems(page);
  if (!items) { textItems(page); return; }
  const it = hitText(items, toBase(e, page));
  if (!it) return setHover(null);
  if (tool === 'select' || tool === 'edittext') setHover(it, page);
  else { setHover(null); docEl.classList.add('over-text'); }
}

// ---------- selecting the PDF's own text (copy / highlight / underline / strike) ----------
function selectionText(items, segs) {
  const lines = lineGroups(items || []);
  return segs.map(sg => {
    const L = lines.find(l => Math.abs(l.top - sg.y) < 0.5); if (!L) return '';
    return L.items.map(it => {
      const n = Math.max(1, it.str.length), cw = it.w / n;
      const c0 = Math.max(0, Math.round((sg.x - it.x) / cw)), c1 = Math.min(n, Math.round((sg.x + sg.w - it.x) / cw));
      return c1 > c0 ? it.str.slice(c0, c1) : '';
    }).join(' ').replace(/\s+/g, ' ').trim();
  }).filter(Boolean).join('\n');
}
export function clearTextSelection() {
  document.querySelectorAll('.tsel, .sel-bar').forEach(n => n.remove());
  S.ui.textSel = null;
}
function drawTextSelection(page, segs) {
  document.querySelectorAll('.tsel').forEach(n => n.remove());
  const layer = pageEls.get(page.id).querySelector('.objs'); const z = S.ui.zoom;
  segs.forEach(sg => { const d = document.createElement('div'); d.className = 'tsel'; Object.assign(d.style, { left: sg.x * z + 'px', top: sg.y * z + 'px', width: sg.w * z + 'px', height: sg.h * z + 'px' }); layer.appendChild(d); });
}
function showSelectionBar(page, segs) {
  document.querySelectorAll('.sel-bar').forEach(n => n.remove());
  const layer = pageEls.get(page.id).querySelector('.objs'); const z = S.ui.zoom;
  const first = segs[0];
  const bar = document.createElement('div'); bar.className = 'sel-bar';
  bar.innerHTML = [['copy', 'copy', 'Copy'], ['highlight', 'highlight', 'Highlight'], ['underline', 'underline', 'Underline'], ['strike', 'strike', 'Strike']]
    .map(([k, ic, l]) => `<button data-k="${k}" title="${l}">${icon(ic, 16)}<span>${l}</span></button>`).join('');
  Object.assign(bar.style, { left: first.x * z + 'px', top: Math.max(0, first.y * z - 46) + 'px' });   // above the selection
  bar.addEventListener('pointerdown', ev => ev.stopPropagation());
  bar.addEventListener('click', async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    const k = b.dataset.k, sel = S.ui.textSel;
    if (k === 'copy') {
      try { await navigator.clipboard.writeText(sel.text); hooks.toast('Copied.', 1200); } catch { hooks.toast('Press Ctrl+C (Cmd+C) to copy.'); }
      return;
    }
    const props = baseProps(k);
    const made = sel.segs.map(sg => ({ id: uid(), page: page.id, type: k, rot: 0, ...props, ...sg }));
    S.doc.objects.push(...made); clearTextSelection();
    S.ui.selection = made.map(o => o.id); commit('Add ' + k); refreshObjects(); emit({ selection: true });
  });
  layer.appendChild(bar);
}
function startTextSelect(e, page, p0, items) {
  clearTextSelection();
  let p1 = p0, dragged = false, segs = null;
  track(ev => {
    p1 = toBase(ev, page);
    if (!dragged && Math.hypot(p1.x - p0.x, p1.y - p0.y) * S.ui.zoom < 4) return;
    dragged = true; setHover(null);
    segs = markSegments(items, p0, p1);
    if (segs) drawTextSelection(page, segs);
  }, ev => {
    if (!dragged) { editExistingText(page, p0, { quiet: false, at: { x: ev.clientX, y: ev.clientY } }); return; }
    if (!segs) { clearTextSelection(); return; }
    S.ui.textSel = { page: page.id, segs, text: selectionText(items, segs) };
    showSelectionBar(page, segs);
  });
}

// ---------- page building ----------
function geom(page) {
  const R = displayRot(page), z = S.ui.zoom;
  const W = page.w * z, H = page.h * z;
  return { R, z, W, H, dw: R % 180 ? H : W, dh: R % 180 ? W : H };
}

export function rebuildPages() {
  const ids = new Set(S.doc.pages.map(p => p.id));
  for (const [id, el] of pageEls) if (!ids.has(id)) { io.unobserve(el); el.remove(); pageEls.delete(id); renderState.delete(id); textLayerState.delete(id); visible.delete(id); }
  S.doc.pages.forEach((p, i) => {
    let el = pageEls.get(p.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'page'; el.dataset.id = p.id;
      el.innerHTML = '<canvas class="pc"></canvas><div class="layer"><div class="tl textLayer"></div><div class="objs"></div></div><div class="pnum"></div>';
      pageEls.set(p.id, el); io.observe(el);
    }
    if (docEl.children[i] !== el) docEl.insertBefore(el, docEl.children[i] || null);
    const g = geom(p);
    el.style.width = g.dw + 'px'; el.style.height = g.dh + 'px';
    const layer = el.querySelector('.layer');
    Object.assign(layer.style, { width: g.W + 'px', height: g.H + 'px', left: (g.dw - g.W) / 2 + 'px', top: (g.dh - g.H) / 2 + 'px', transform: `rotate(${g.R}deg)` });
    el.querySelector('.tl').style.setProperty('--scale-factor', g.z);
    el.querySelector('.pnum').textContent = `${i + 1}`;
    el.classList.toggle('blank', !p.src);
    if (visible.has(p.id)) renderPage(p.id);
  });
  refreshObjects();
  updateCurrent();
}

async function renderPage(id) {
  const p = pageById(id); const el = pageEls.get(id); if (!p || !el) return;
  const g = geom(p); const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const key = `${g.z}:${g.R}:${p.src}:${p.idx}`;
  if (renderState.get(id) === key) return;
  renderState.set(id, key);
  const canvas = el.querySelector('canvas.pc');
  if (canvas._task) { try { canvas._task.cancel(); } catch {} }
  if (!p.src) {
    canvas.width = Math.round(g.dw * dpr); canvas.height = Math.round(g.dh * dpr);
    canvas.style.width = g.dw + 'px'; canvas.style.height = g.dh + 'px';
    const c = canvas.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height);
    return;
  }
  const src = S.sources.get(p.src);
  try {
    const pg = await src.pdf.getPage(p.idx + 1);
    if (renderState.get(id) !== key) return;
    const vp = pg.getViewport({ scale: g.z * dpr, rotation: g.R });
    const off = document.createElement('canvas');
    off.width = Math.round(vp.width); off.height = Math.round(vp.height);
    const task = pg.render({ canvasContext: off.getContext('2d'), viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE });
    canvas._task = task;
    await task.promise;
    if (renderState.get(id) !== key) return;
    canvas.width = off.width; canvas.height = off.height;
    canvas.style.width = g.dw + 'px'; canvas.style.height = g.dh + 'px';
    canvas.getContext('2d').drawImage(off, 0, 0);
    renderTextLayer(p, pg, el, g.z);
    textItems(p);                               // warm the cache: hover, selection and editing respond at once
  } catch (e) {
    if (e && e.name === 'RenderingCancelledException') return;
    renderState.delete(id); console.warn('render failed', e);
  }
}

async function renderTextLayer(p, pg, el, z) {
  const key = `${z}:${p.src}:${p.idx}`;
  if (textLayerState.get(p.id) === key) return;
  textLayerState.set(p.id, key);
  const tl = el.querySelector('.tl'); tl.innerHTML = '';
  try {
    const vp = pg.getViewport({ scale: z, rotation: 0 });
    const layer = new pdfjsLib.TextLayer({ textContentSource: pg.streamTextContent(), container: tl, viewport: vp });
    await layer.render();
  } catch { textLayerState.delete(p.id); }
}

export function setZoom(z, keepPage = true) {
  z = Math.max(0.25, Math.min(5, z));
  const cur = S.ui.current; const pel = pageEls.get(S.doc.pages[cur]?.id);
  const rel = pel ? (scrollEl.scrollTop - pel.offsetTop) / pel.offsetHeight : 0;
  S.ui.zoom = z;
  rebuildPages();
  if (keepPage && pel) scrollEl.scrollTop = pel.offsetTop + rel * pel.offsetHeight;
  emit({ zoom: true });
}
export function fit(mode) {
  const p = S.doc.pages[S.ui.current] || S.doc.pages[0]; if (!p) return;
  const R = displayRot(p); const pw = R % 180 ? p.h : p.w, ph = R % 180 ? p.w : p.h;
  const aw = scrollEl.clientWidth - 64, ah = scrollEl.clientHeight - 48;
  setZoom(mode === 'width' ? aw / pw : Math.min(aw / pw, ah / ph));
  if (mode === 'page') scrollToPage(S.ui.current);
}
export function scrollToPage(i, smooth = false) {
  const p = S.doc.pages[i]; const el = p && pageEls.get(p.id); if (!el) return;
  scrollEl.scrollTo({ top: el.offsetTop - 20, behavior: smooth ? 'smooth' : 'auto' });
  S.ui.current = i; emit({ current: true });
}
function updateCurrent() {
  if (!S.doc.pages.length) return;
  const mid = scrollEl.scrollTop + scrollEl.clientHeight * 0.35;
  let best = 0;
  S.doc.pages.forEach((p, i) => { const el = pageEls.get(p.id); if (el && el.offsetTop <= mid) best = i; });
  if (best !== S.ui.current) { S.ui.current = best; emit({ current: true }); }
}
export const pageEl = id => pageEls.get(id);
export function invalidateRenders() { renderState.clear(); textLayerState.clear(); S.doc.pages.forEach(p => visible.has(p.id) && renderPage(p.id)); }

// ---------- objects ----------
export function refreshObjects() {
  const byPage = new Map(S.doc.pages.map(p => [p.id, []]));
  S.doc.objects.forEach(o => byPage.get(o.page)?.push(o));
  for (const p of S.doc.pages) {
    const el = pageEls.get(p.id); if (!el) continue;
    const objs = el.querySelector('.objs');
    const want = byPage.get(p.id) || [];
    const ids = new Set(want.map(o => o.id));
    objs.querySelectorAll(':scope > .obj').forEach(n => { if (!ids.has(n.dataset.id)) n.remove(); });
    want.forEach((o, i) => {
      let n = objs.querySelector(`:scope > .obj[data-id="${o.id}"]`);
      if (!n) { n = document.createElement('div'); n.className = 'obj'; n.dataset.id = o.id; }
      if (objs.children[i] !== n) objs.insertBefore(n, objs.children[i] || null);
      drawObj(n, o);
    });
    drawWidgets(p, objs);
    drawHits(p, objs);
  }
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function drawObj(n, o) {
  const z = S.ui.zoom, W = o.w * z, H = o.h * z;
  const sel = S.ui.selection.includes(o.id);
  n.className = `obj t-${o.type}${o.orig ? ' orig' : ''}${o.editorOnly ? ' editor-only' : ''}${o.ftype ? ' f-' + o.ftype : ''}${sel ? ' sel' : ''}${S.ui.editing === o.id ? ' editing' : ''}`;
  Object.assign(n.style, { left: o.x * z + 'px', top: o.y * z + 'px', width: W + 'px', height: H + 'px', transform: o.rot ? `rotate(${o.rot}deg)` : '', opacity: o.opacity ?? 1 });
  const sig = JSON.stringify([o, z, o.type === 'text' ? resolveText(o) : 0]);
  if (n._sig === sig && !(o.type === 'text')) { ensureHandles(n, sel, o); return; }
  n._sig = sig;
  const sw = (o.strokeWidth ?? 2) * z;
  switch (o.type) {
    case 'text': {
      let tx = n.querySelector('.tx');
      if (!tx) { n.innerHTML = '<div class="tx" spellcheck="false"></div>'; tx = n.querySelector('.tx'); }
      Object.assign(tx.style, {
        fontFamily: (o.cssFont && o.orig && o.font === o.orig.family ? `"${o.cssFont}", ` : '') + (FONT_CSS[o.font] || FONT_CSS.Helvetica), fontSize: o.size * z + 'px', lineHeight: o.lineHeight || 1.25,
        color: o.color, fontWeight: o.bold && !(o.cssFont && o.orig && o.bold === o.orig.bold && o.font === o.orig.family) ? 700 : 400, fontStyle: o.italic ? 'italic' : 'normal',
        textDecoration: o.underline ? 'underline' : 'none', textAlign: o.align || 'left', padding: TEXT_PAD * z + 'px',
        background: o.bg || 'transparent',
      });
      if (document.activeElement !== tx) tx.textContent = resolveText(o);
      break;
    }
    case 'image': case 'signature': {
      const a = S.assets.get(o.asset);
      n.innerHTML = a ? `<img src="${a.url}" draggable="false" alt="">` : '<div class="missing">image</div>';
      break;
    }
    case 'rect': {
      const r = Math.min(o.radius || 0, o.w / 2, o.h / 2) * z;
      n.innerHTML = `<svg width="${W}" height="${H}"><rect x="0" y="0" width="${W}" height="${H}" rx="${r}" fill="${o.fill || 'none'}" stroke="${o.stroke || 'none'}" stroke-width="${o.stroke ? sw : 0}"/></svg>`;
      break;
    }
    case 'ellipse':
      n.innerHTML = `<svg width="${W}" height="${H}"><ellipse cx="${W / 2}" cy="${H / 2}" rx="${W / 2}" ry="${H / 2}" fill="${o.fill || 'none'}" stroke="${o.stroke || 'none'}" stroke-width="${o.stroke ? sw : 0}"/></svg>`;
      break;
    case 'line': case 'arrow': case 'pen': {
      const pts = o.pts.map(([px, py]) => [px * W, py * H]);
      let d = 'M' + pts.map(p => p.join(' ')).join(' L');
      let head = '';
      if (o.type === 'arrow') {
        const hp = arrowHead(pts[0], pts[1], Math.max(6, (o.strokeWidth ?? 2) * 3.5) * z);
        head = `<path d="M${hp.map(p => p.join(' ')).join(' L')}Z" fill="${o.stroke}" stroke="none"/>`;
      }
      n.innerHTML = `<svg width="${W}" height="${H}"><path d="${d}" fill="none" stroke="${o.stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>${head}</svg>`;
      break;
    }
    case 'highlight': n.innerHTML = `<div class="hl" style="background:${o.color}"></div>`; break;
    case 'underline': case 'strike': {
      const t = Math.max(1, o.h * 0.08) * z; const y = o.type === 'underline' ? H - t / 2 : H * 0.55;
      n.innerHTML = `<svg width="${W}" height="${H}"><line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="${o.color}" stroke-width="${t}"/></svg>`;
      break;
    }
    case 'whiteout': n.innerHTML = `<div class="wo" style="background:${o.color || '#fff'}"></div>`; break;
    case 'redact': n.innerHTML = '<div class="rd"><span>Redacted on download</span></div>'; break;
    case 'note': n.innerHTML = `<div class="nt" style="color:${o.color}">${icon('note', Math.max(12, W * 0.9))}</div>`; break;
    case 'link': n.innerHTML = `<div class="lk"><span>${esc(o.url ? o.url : o.dest ? 'Page ' + o.dest : 'Link')}</span></div>`; break;
    case 'field': n.innerHTML = fieldPreview(o, z); break;
  }
  ensureHandles(n, sel, o);
}

function fieldPreview(o, z) {
  const fs = (o.fontSize || 11) * z;
  const st = `background:${o.bg || 'rgba(95,140,255,.08)'};border-color:${o.border || '#5b7cfa'};color:${o.textColor || '#111'};font-size:${fs}px`;
  const nm = `<em class="fname">${esc(o.name)}</em>`;
  switch (o.ftype) {
    case 'checkbox': return `<div class="fx box" style="${st}">${o.value ? '✓' : ''}</div>${nm}`;
    case 'radio': return `<div class="fx round" style="${st}">${o.value ? '●' : ''}</div>${nm}`;
    case 'dropdown': return `<div class="fx" style="${st}"><span>${esc(o.value || (o.options || [])[0] || '')}</span><b>▾</b></div>${nm}`;
    case 'list': return `<div class="fx list" style="${st}">${(o.options || []).map(x => `<div>${esc(x)}</div>`).join('')}</div>${nm}`;
    case 'submit': case 'reset': return `<div class="fx btn" style="${st}">${esc(o.label || (o.ftype === 'submit' ? 'Submit' : 'Reset'))}</div>${nm}`;
    default: return `<div class="fx" style="${st}"><span>${esc(o.value || '')}</span></div>${nm}`;
  }
}

export function arrowHead(a, b, len) {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const l = (d) => [b[0] - len * Math.cos(ang + d), b[1] - len * Math.sin(ang + d)];
  return [b, l(0.42), l(-0.42)];
}

function ensureHandles(n, sel, o) {
  let hs = n.querySelector(':scope > .handles');
  if (!sel || S.ui.editing === o.id) { if (hs) hs.remove(); return; }
  if (!hs) {
    hs = document.createElement('div'); hs.className = 'handles';
    const list = o.type === 'note' ? [] : o.type === 'text' ? ['w', 'e'] : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    hs.innerHTML = list.map(h => `<i class="h h-${h}" data-h="${h}"></i>`).join('');
    n.appendChild(hs);
  }
}

// Existing AcroForm fields of the primary source, filled in place.
function drawWidgets(p, objs) {
  const src = p.src && S.sources.get(p.src);
  const ws = src && src.primary ? S.formWidgets.filter(w => w.srcIdx === p.idx) : [];
  let box = objs.querySelector(':scope > .widgets');
  if (!ws.length) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement('div'); box.className = 'widgets'; objs.prepend(box); }
  const z = S.ui.zoom;
  const key = z + ':' + ws.length;
  if (box._key !== key) {
    box._key = key; box.innerHTML = '';
    ws.forEach((w, i) => {
      let el;
      if (w.type === 'text') el = document.createElement(w.multiline ? 'textarea' : 'input');
      else if (w.type === 'checkbox' || w.type === 'radio') { el = document.createElement('input'); el.type = w.type === 'checkbox' ? 'checkbox' : 'radio'; el.name = 'rg_' + w.name; }
      else { el = document.createElement('select'); if (w.type === 'list') { el.size = Math.max(2, Math.min(6, w.options.length)); el.multiple = w.multi; } if (w.type === 'dropdown') el.innerHTML = '<option value=""></option>'; el.insertAdjacentHTML('beforeend', w.options.map(o => `<option>${esc(o)}</option>`).join('')); }
      el.className = 'fw fw-' + w.type; el.dataset.name = w.name; el.dataset.i = i; el.title = w.name;
      if (w.readOnly) el.disabled = true;
      Object.assign(el.style, { left: w.x * z + 'px', top: w.y * z + 'px', width: w.w * z + 'px', height: w.h * z + 'px', fontSize: Math.max(8, Math.min(w.h * 0.62, 13)) * z + 'px' });
      const write = () => {
        let v;
        if (w.type === 'text') v = el.value;
        else if (w.type === 'checkbox') v = el.checked;
        else if (w.type === 'radio') v = el.checked ? w.onValue : S.doc.fields[w.name];
        else if (w.type === 'dropdown') v = el.value;
        else v = [...el.selectedOptions].map(o => o.value);
        S.doc.fields[w.name] = v;
        box.querySelectorAll(`[data-name="${CSS.escape(w.name)}"]`).forEach(x => x !== el && syncWidget(x));
      };
      el.addEventListener('input', write);
      el.addEventListener('change', () => { write(); commit('Fill form'); });
      el._w = w;
      box.appendChild(el);
    });
  }
  box.querySelectorAll('.fw').forEach(syncWidget);
}
function syncWidget(el) {
  const w = el._w, v = S.doc.fields[w.name];
  if (document.activeElement === el) return;
  if (w.type === 'text') el.value = v ?? '';
  else if (w.type === 'checkbox') el.checked = !!v;
  else if (w.type === 'radio') el.checked = v != null && v === w.onValue;
  else if (w.type === 'dropdown') el.value = v ?? '';
  else [...el.options].forEach(o => o.selected = (v || []).includes(o.value));
}

function drawHits(p, objs) {
  objs.querySelectorAll(':scope > .hit').forEach(n => n.remove());
  const hits = S.ui.hits || []; const z = S.ui.zoom;
  hits.forEach((h, i) => {
    if (h.page !== p.id) return;
    const d = document.createElement('div'); d.className = 'hit' + (i === S.ui.hit ? ' cur' : '');
    Object.assign(d.style, { left: h.x * z + 'px', top: h.y * z + 'px', width: h.w * z + 'px', height: h.h * z + 'px' });
    objs.appendChild(d);
  });
}

// ---------- coordinates ----------
function toBase(e, page) {
  const el = pageEls.get(page.id); const r = el.getBoundingClientRect(); const g = geom(page);
  const [lx, ly] = rotV(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2), -g.R);
  return { x: (lx + g.W / 2) / g.z, y: (ly + g.H / 2) / g.z };
}
const deltaBase = (dx, dy, page) => { const [x, y] = rotV(dx, dy, -displayRot(page)); return { x: x / S.ui.zoom, y: y / S.ui.zoom }; };

// ---------- selection ----------
export function select(ids, add = false) {
  if (S.ui.editing && !ids.includes(S.ui.editing)) stopEditing();
  S.ui.selection = add ? [...new Set([...S.ui.selection, ...ids])] : ids;
  emit({ selection: true }); refreshObjects();
}
export function deleteSelection() {
  if (!S.ui.selection.length) return;
  const del = new Set(S.ui.selection);
  S.doc.objects.forEach(o => { if (del.has(o.id) && o.cover) del.add(o.cover); });
  S.doc.objects = S.doc.objects.filter(o => !del.has(o.id));
  S.ui.selection = []; S.ui.editing = null;
  commit('Delete'); refreshObjects(); emit({ selection: true });
}
export function duplicateSelection(dx = 12, dy = 12, list) {
  const src = list || S.ui.selection.map(objById).filter(Boolean);
  if (!src.length) return;
  const copies = src.map(o => ({ ...structuredClone(o), id: uid(), x: o.x + dx, y: o.y + dy, cover: undefined, name: o.type === 'field' ? uniqueFieldName(o.name) : o.name }));
  S.doc.objects.push(...copies);
  S.ui.selection = copies.map(c => c.id);
  commit('Duplicate'); refreshObjects(); emit({ selection: true });
}
export function nudge(dx, dy) {
  S.ui.selection.map(objById).forEach(o => { o.x += dx; o.y += dy; });
  refreshObjects(); clearTimeout(nudge._t); nudge._t = setTimeout(() => commit('Move'), 400);
}

export function uniqueFieldName(base = 'field') {
  const names = new Set([...S.doc.objects.filter(o => o.type === 'field').map(o => o.name), ...S.formWidgets.map(w => w.name)]);
  const stem = String(base).replace(/_\d+$/, '');
  let i = 1, n = `${stem}_${i}`;
  while (names.has(n)) n = `${stem}_${++i}`;
  return n;
}

// ---------- text editing ----------
export function startEditing(id, caretEnd = true, at = null) {
  const o = objById(id); if (!o || o.type !== 'text') return;
  if (o.tpl) { hooks.toast('Page-number text is generated. Change it in Document → Page numbers.'); return; }
  S.ui.editing = id; S.ui.selection = [id]; refreshObjects(); emit({ selection: true });
  const n = document.querySelector(`.obj[data-id="${id}"] .tx`); if (!n) return;
  try { n.contentEditable = 'plaintext-only'; } catch { n.contentEditable = 'true'; }
  if (n.contentEditable !== 'plaintext-only') n.contentEditable = 'true';
  n.focus();
  let r = null;
  if (at) {                                   // put the caret where the user clicked
    if (document.caretPositionFromPoint) { const cp = document.caretPositionFromPoint(at.x, at.y); if (cp && n.contains(cp.offsetNode)) { r = document.createRange(); r.setStart(cp.offsetNode, cp.offset); } }
    else if (document.caretRangeFromPoint) { const cr = document.caretRangeFromPoint(at.x, at.y); if (cr && n.contains(cr.startContainer)) r = cr; }
  }
  if (!r && caretEnd) { r = document.createRange(); r.selectNodeContents(n); }
  if (r) { r.collapse(!at); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  n.oninput = () => { o.text = n.innerText.replace(/\n$/, ''); fitTextHeight(o, n); };
  n.onblur = () => setTimeout(() => { if (S.ui.editing === id) stopEditing(); }, 0);
}
export function stopEditing() {
  const id = S.ui.editing; if (!id) return;
  S.ui.editing = null;
  const n = document.querySelector(`.obj[data-id="${id}"] .tx`);
  if (n) { n.contentEditable = 'false'; n.oninput = n.onblur = null; }
  const o = objById(id);
  if (o && !o.orig && !(o.text || '').trim()) {
    S.doc.objects = S.doc.objects.filter(x => x.id !== id && x.id !== o.cover);
    S.ui.selection = S.ui.selection.filter(x => x !== id);
  }
  commit('Edit text'); refreshObjects(); emit({ selection: true });
}
export function fitTextHeight(o, n) {
  n = n || document.querySelector(`.obj[data-id="${o.id}"] .tx`); if (!n) return;
  const h = n.scrollHeight / S.ui.zoom;
  if (Math.abs(h - o.h) > 0.5) { o.h = h; n.parentElement.style.height = h * S.ui.zoom + 'px'; }
  if (o.orig) { const w = Math.max(8, n.scrollWidth / S.ui.zoom); if (Math.abs(w - o.w) > 0.5) { o.w = w; n.parentElement.style.width = w * S.ui.zoom + 'px'; } }
}
export function fitAllText() { S.doc.objects.forEach(o => o.type === 'text' && fitTextHeight(o)); }

// ---------- pointer handling ----------
function onDblClick(e) {
  const on = e.target.closest('.obj');
  if (on && S.ui.tool === 'select') {
    const o = objById(on.dataset.id);
    if (o?.type === 'text') startEditing(o.id);
    else if (o) emit({ focusProps: true });
  }
}

function onPointerDown(e) {
  if (e.button !== 0) return;
  const pageNode = e.target.closest('.page'); if (!pageNode) return;
  const page = pageById(pageNode.dataset.id); if (!page) return;
  if (e.target.closest('.fw')) return;                       // native form widget
  if (e.target.closest('.obj.editing')) return;               // typing in a text box
  const tool = S.ui.tool;
  if (tool === 'textsel') return;
  S.ui.current = pageIndex(page.id); emit({ current: true });
  const handle = e.target.closest('.h');
  const objNode = e.target.closest('.obj');
  if (handle && objNode) return startResize(e, page, objById(objNode.dataset.id), handle.dataset.h);
  if (objNode && (tool === 'select' || (tool === 'text' && objById(objNode.dataset.id)?.type === 'text'))) {
    const o = objById(objNode.dataset.id);
    if (tool === 'text') { e.preventDefault(); return startEditing(o.id, true, { x: e.clientX, y: e.clientY }); }
    if (e.shiftKey) { select(S.ui.selection.includes(o.id) ? S.ui.selection.filter(x => x !== o.id) : [...S.ui.selection, o.id]); return; }
    if (!S.ui.selection.includes(o.id)) select([o.id]);
    return startMove(e, page, objNode, o);
  }
  if (S.ui.editing) stopEditing();
  e.preventDefault();
  const pt = toBase(e, page);
  if (tool !== 'select') clearTextSelection();
  switch (tool) {
    case 'select': {
      clearTextSelection();
      const items = cachedTextItems(page);
      if (page.src && items && hitText(items, pt)) return startTextSelect(e, page, pt, items);
      if (page.src && !items) textItems(page);
      return startMarquee(e, page, pt);
    }
    case 'text': return createText(page, pt);
    case 'edittext': return editExistingText(page, pt, { at: { x: e.clientX, y: e.clientY } });
    case 'note': return createAt(page, pt, { type: 'note', w: 20, h: 20, text: '', color: S.style.noteColor }, true);
    case 'image': return hooks.onCreateImage?.(page, pt);
    case 'signature': return hooks.onCreateSignature?.(page, pt);
    case 'pen': return startPen(e, page, pt);
    case 'line': case 'arrow': return startLine(e, page, pt, tool);
    case 'highlight': case 'underline': case 'strike': return startMark(e, page, pt, tool);
    default: return startBox(e, page, pt, tool);
  }
}

function track(onMove, onUp) {
  const mv = ev => onMove(ev);
  const up = ev => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); onUp(ev); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}

function startMove(e, page, objNode, target) {
  const sx = e.clientX, sy = e.clientY;
  const items = S.ui.selection.map(objById).filter(Boolean).map(o => ({ o, x: o.x, y: o.y, page: pageById(o.page) }));
  const covers = items.map(it => it.o.cover && objById(it.o.cover)).filter(Boolean).map(c => ({ o: c, x: c.x, y: c.y, page: pageById(c.page) }));
  const all = [...items, ...covers.filter(c => !items.some(i => i.o.id === c.o.id))];
  let moved = false;
  track(ev => {
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (!moved && Math.hypot(dx, dy) < 3) return;
    moved = true;
    all.forEach(it => { const d = deltaBase(dx, dy, it.page); it.o.x = it.x + d.x; it.o.y = it.y + d.y; });
    refreshObjects(); emit({ moving: true });
  }, ev => {
    if (moved) { commit('Move'); emit({ selection: true }); return; }
    // a plain click on a text box edits it, caret where you clicked; dragging moves it
    if (target && target.type === 'text' && !e.shiftKey && S.ui.selection.length === 1) startEditing(target.id, true, { x: ev.clientX, y: ev.clientY });
    // a click on a highlight / underline / strikeout edits the text underneath it
    else if (target && ['highlight', 'underline', 'strike'].includes(target.type) && !e.shiftKey && S.ui.tool === 'select')
      editExistingText(page, toBase(ev, page), { quiet: true, at: { x: ev.clientX, y: ev.clientY } });
  });
}

function startResize(e, page, o, h) {
  e.preventDefault(); e.stopPropagation();
  const sx = e.clientX, sy = e.clientY;
  const start = { x: o.x, y: o.y, w: o.w, h: o.h };
  const keepAspect = (o.type === 'image' || o.type === 'signature') && h.length === 2;
  const total = displayRot(page) + (o.rot || 0);
  track(ev => {
    const [ldx, ldy] = rotV(ev.clientX - sx, ev.clientY - sy, -total).map(v => v / S.ui.zoom);
    let l = -start.w / 2, r = start.w / 2, t = -start.h / 2, b = start.h / 2;
    if (h.includes('e')) r += ldx; if (h.includes('w')) l += ldx;
    if (h.includes('s')) b += ldy; if (h.includes('n')) t += ldy;
    let w = Math.max(4, r - l), hh = Math.max(4, b - t);
    if ((keepAspect && !ev.shiftKey) || (!keepAspect && ev.shiftKey && h.length === 2)) {
      const k = Math.max(w / start.w, hh / start.h); w = start.w * k; hh = start.h * k;
      if (h.includes('w')) l = r - w; else r = l + w;
      if (h.includes('n')) t = b - hh; else b = t + hh;
    } else {
      if (h.includes('w')) l = r - w; else r = l + w;
      if (h.includes('n')) t = b - hh; else b = t + hh;
    }
    const [cx, cy] = rotV((l + r) / 2, (t + b) / 2, o.rot || 0);
    const ccx = start.x + start.w / 2 + cx, ccy = start.y + start.h / 2 + cy;
    o.w = w; o.x = ccx - w / 2;
    if (o.type !== 'text') { o.h = hh; o.y = ccy - hh / 2; } else { o.y = ccy - start.h / 2; }
    refreshObjects();
    if (o.type === 'text') fitTextHeight(o);
    emit({ moving: true });
  }, () => { commit('Resize'); emit({ selection: true }); });
}

function startMarquee(e, page, p0) {
  const layer = pageEls.get(page.id).querySelector('.objs');
  const box = document.createElement('div'); box.className = 'marquee'; layer.appendChild(box);
  let p1 = p0;
  if (!e.shiftKey) select([]);
  track(ev => {
    p1 = toBase(ev, page); const z = S.ui.zoom;
    Object.assign(box.style, { left: Math.min(p0.x, p1.x) * z + 'px', top: Math.min(p0.y, p1.y) * z + 'px', width: Math.abs(p1.x - p0.x) * z + 'px', height: Math.abs(p1.y - p0.y) * z + 'px' });
  }, ev => {
    box.remove();
    const x0 = Math.min(p0.x, p1.x), x1 = Math.max(p0.x, p1.x), y0 = Math.min(p0.y, p1.y), y1 = Math.max(p0.y, p1.y);
    if (x1 - x0 < 2 && y1 - y0 < 2) {          // a click (not a drag) on the PDF's own text edits that line
      if (!e.shiftKey) editExistingText(page, p0, { quiet: true, at: { x: ev.clientX, y: ev.clientY } });
      return;
    }
    const hit = objsOn(page.id).filter(o => o.x < x1 && o.x + o.w > x0 && o.y < y1 && o.y + o.h > y0).map(o => o.id);
    select(hit, e.shiftKey);
  });
}

function baseProps(type) {
  const st = S.style;
  switch (type) {
    case 'rect': case 'ellipse': return { stroke: st.stroke, fill: st.fill, strokeWidth: st.strokeWidth, opacity: st.opacity, radius: type === 'rect' ? st.radius : 0 };
    case 'line': case 'arrow': case 'pen': return { stroke: st.stroke, strokeWidth: st.strokeWidth, opacity: st.opacity };
    case 'highlight': return { color: st.hlColor, opacity: 0.45 };
    case 'underline': case 'strike': return { color: st.markColor, opacity: 1 };
    case 'whiteout': return { color: st.whiteColor, opacity: 1 };
    case 'redact': return {};
    case 'link': return { url: '', dest: 0 };
    default: return {};
  }
}

const FIELD_TYPES = { ftext: 'text', fcheck: 'checkbox', fradio: 'radio', fdrop: 'dropdown', flist: 'list', fsubmit: 'submit', freset: 'reset' };
const FIELD_SIZE = { text: [160, 22], checkbox: [14, 14], radio: [14, 14], dropdown: [140, 22], list: [140, 60], submit: [90, 24], reset: [90, 24] };
export function newField(ftype, x, y, w, h) {
  const base = { text: 'text', checkbox: 'check', radio: 'choice', dropdown: 'dropdown', list: 'list', submit: 'submit', reset: 'reset' }[ftype];
  const o = { type: 'field', ftype, name: uniqueFieldName(base), x, y, w, h, rot: 0, value: ftype === 'checkbox' || ftype === 'radio' ? false : '', fontSize: 11, textColor: '#111111', bg: '#ffffff', border: '#5b7cfa', required: false, readOnly: false, opacity: 1 };
  if (ftype === 'text') o.multiline = false;
  if (ftype === 'radio') { o.group = 'choice_group'; o.option = 'option_1'; }
  if (ftype === 'dropdown' || ftype === 'list') { o.options = ['Option 1', 'Option 2', 'Option 3']; o.value = ''; }
  if (ftype === 'submit') { o.label = 'Submit'; o.url = ''; o.bg = '#5b7cfa'; o.textColor = '#ffffff'; }
  if (ftype === 'reset') { o.label = 'Reset'; o.bg = '#eef1f8'; }
  if (ftype === 'radio') {
    const others = S.doc.objects.filter(q => q.type === 'field' && q.ftype === 'radio' && q.group === o.group);
    o.option = 'option_' + (others.length + 1);
  }
  return o;
}

function startBox(e, page, p0, tool) {
  const isField = tool in FIELD_TYPES;
  let o;
  if (isField) { o = newField(FIELD_TYPES[tool], p0.x, p0.y, 1, 1); }
  else o = { type: tool, x: p0.x, y: p0.y, w: 1, h: 1, rot: 0, ...baseProps(tool) };
  o.id = uid(); o.page = page.id;
  S.doc.objects.push(o);
  let dragged = false;
  track(ev => {
    const p1 = toBase(ev, page);
    if (!dragged && Math.hypot(p1.x - p0.x, p1.y - p0.y) * S.ui.zoom < 4) return;
    dragged = true;
    o.x = Math.min(p0.x, p1.x); o.y = Math.min(p0.y, p1.y); o.w = Math.abs(p1.x - p0.x); o.h = Math.abs(p1.y - p0.y);
    if ((tool === 'underline' || tool === 'strike' || tool === 'highlight') && o.h < 2) o.h = 2;
    refreshObjects();
  }, () => {
    if (!dragged || o.w < 3 || o.h < 3) {
      if (['highlight', 'underline', 'strike'].includes(tool) && dragged) { o.h = Math.max(o.h, 10); }
      else {
        const [dw, dh] = isField ? FIELD_SIZE[o.ftype] : { rect: [120, 80], ellipse: [100, 100], whiteout: [120, 24], redact: [140, 18], link: [120, 20], highlight: [120, 14], underline: [120, 14], strike: [120, 14] }[tool] || [100, 60];
        o.w = dw; o.h = dh; o.x = p0.x; o.y = p0.y;
      }
    }
    if (isField || tool === 'link') {
      const ur = uprightRot(page);
      if (isField && ur) { o.rot = ur; if (ur % 180) { const cx = o.x + o.w / 2, cy = o.y + o.h / 2; [o.w, o.h] = [o.h, o.w]; o.x = cx - o.w / 2; o.y = cy - o.h / 2; } }
    }
    finishCreate(o);
  });
}

// ---------- text-aware highlight / underline / strikeout ----------
function lineGroups(items) {
  const lines = [];
  for (const it of items.filter(i => i.upright).sort((a, b) => (a.y + a.size) - (b.y + b.size) || a.x - b.x)) {
    const base = it.y + it.size;
    let L = lines.find(l => Math.abs(l.base - base) < it.size * 0.45);
    if (!L) { L = { base, items: [], top: it.y, bottom: it.y + it.size * 1.2 }; lines.push(L); }
    L.items.push(it); L.top = Math.min(L.top, it.y); L.bottom = Math.max(L.bottom, it.y + it.size * 1.2);
  }
  lines.sort((a, b) => a.base - b.base); lines.forEach(l => l.items.sort((a, b) => a.x - b.x));
  return lines;
}
function lineAt(lines, y) {
  let i = -1, d = Infinity;
  lines.forEach((l, k) => { const dd = y < l.top ? l.top - y : y > l.bottom ? y - l.bottom : 0; if (dd < d) { d = dd; i = k; } });
  return { i, d };
}
// Text-flow selection from p0 to p1: first line from p0 to its end, middle lines whole, last line up to p1.
export function markSegments(items, p0, p1) {
  const lines = lineGroups(items || []); if (!lines.length) return null;
  const a = lineAt(lines, p0.y), b = lineAt(lines, p1.y);
  const tol = Math.max(4, (lines[a.i].bottom - lines[a.i].top) * 0.6);
  if (a.d > tol && b.d > tol) return null;
  let s = { li: a.i, x: p0.x }, t = { li: b.i, x: p1.x };
  if (s.li > t.li || (s.li === t.li && s.x > t.x)) [s, t] = [t, s];
  const segs = [];
  for (let li = s.li; li <= t.li; li++) {
    const L = lines[li], xs = li === s.li ? s.x : -Infinity, xe = li === t.li ? t.x : Infinity;
    let lo = Infinity, hi = -Infinity;
    for (const it of L.items) {
      const n = Math.max(1, it.str.length), cw = it.w / n;
      const a0 = Math.max(xs, it.x), a1 = Math.min(xe, it.x + it.w); if (a1 <= a0) continue;
      const c0 = Math.max(0, Math.floor((a0 - it.x) / cw + 0.35)), c1 = Math.min(n, Math.ceil((a1 - it.x) / cw - 0.35));
      if (c1 <= c0) continue;
      lo = Math.min(lo, it.x + c0 * cw); hi = Math.max(hi, it.x + c1 * cw);
    }
    if (hi > lo) segs.push({ x: lo, y: L.top, w: hi - lo, h: L.bottom - L.top });
  }
  return segs.length ? segs : null;
}
function wordSegment(items, p) {
  const lines = lineGroups(items || []); const a = lineAt(lines, p.y); if (a.i < 0 || a.d > 2) return null;
  const L = lines[a.i]; const it = L.items.find(t => p.x >= t.x && p.x <= t.x + t.w); if (!it) return null;
  const n = Math.max(1, it.str.length), cw = it.w / n; let k = Math.min(n - 1, Math.floor((p.x - it.x) / cw));
  if (/\s/.test(it.str[k])) return null;
  let i0 = k, i1 = k + 1;
  while (i0 > 0 && !/\s/.test(it.str[i0 - 1])) i0--;
  while (i1 < n && !/\s/.test(it.str[i1])) i1++;
  return [{ x: it.x + i0 * cw, y: L.top, w: (i1 - i0) * cw, h: L.bottom - L.top }];
}
function startMark(e, page, p0, tool) {
  const props = baseProps(tool);
  let items = cachedTextItems(page);
  const ready = textItems(page).then(x => { items = x; });
  let p1 = p0, dragged = false, temp = [];
  const show = segs => {
    S.doc.objects = S.doc.objects.filter(o => !temp.includes(o));
    temp = segs.map(sg => ({ id: uid(), page: page.id, type: tool, rot: 0, ...props, ...sg }));
    S.doc.objects.push(...temp); refreshObjects();
  };
  const rect = () => [{ x: Math.min(p0.x, p1.x), y: Math.min(p0.y, p1.y), w: Math.max(3, Math.abs(p1.x - p0.x)), h: Math.max(tool === 'highlight' ? 10 : 6, Math.abs(p1.y - p0.y)) }];
  track(ev => {
    p1 = toBase(ev, page);
    if (!dragged && Math.hypot(p1.x - p0.x, p1.y - p0.y) * S.ui.zoom < 4) return;
    dragged = true;
    show((items && items.length && markSegments(items, p0, p1)) || rect());
  }, async () => {
    await ready;
    let segs = dragged ? markSegments(items, p0, p1) : wordSegment(items, p0);
    if (!segs) {
      if (!dragged) {
        show([]);
        if (page.src && !(items || []).length) hooks.onNoText?.(page);
        else hooks.toast('Drag across the text you want to mark.');
        return;
      }
      segs = rect();
    }
    show(segs);
    const made = temp; temp = [];
    S.ui.selection = made.map(o => o.id);
    commit('Add ' + tool); refreshObjects(); emit({ selection: true });
    hooks.afterCreate(made[0], true);
  });
}

function startLine(e, page, p0, tool) {
  const o = { id: uid(), page: page.id, type: tool, x: p0.x, y: p0.y, w: 1, h: 1, rot: 0, pts: [[0, 0], [1, 1]], ...baseProps(tool) };
  S.doc.objects.push(o);
  let p1 = p0;
  const set = (a, b) => {
    const pad = 0.5;
    o.x = Math.min(a.x, b.x) - pad; o.y = Math.min(a.y, b.y) - pad;
    o.w = Math.abs(b.x - a.x) + pad * 2; o.h = Math.abs(b.y - a.y) + pad * 2;
    o.pts = [[(a.x - o.x) / o.w, (a.y - o.y) / o.h], [(b.x - o.x) / o.w, (b.y - o.y) / o.h]];
  };
  track(ev => {
    p1 = toBase(ev, page);
    if (ev.shiftKey) { const dx = p1.x - p0.x, dy = p1.y - p0.y; const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4); const L = Math.hypot(dx, dy); p1 = { x: p0.x + L * Math.cos(a), y: p0.y + L * Math.sin(a) }; }
    set(p0, p1); refreshObjects();
  }, () => {
    if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < 3) set(p0, { x: p0.x + 120, y: p0.y });
    finishCreate(o);
  });
}

function startPen(e, page, p0) {
  const pts = [p0];
  const o = { id: uid(), page: page.id, type: 'pen', x: p0.x, y: p0.y, w: 1, h: 1, rot: 0, pts: [[0, 0]], ...baseProps('pen') };
  S.doc.objects.push(o);
  const set = () => {
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y), pad = 0.5;
    o.x = Math.min(...xs) - pad; o.y = Math.min(...ys) - pad;
    o.w = Math.max(1, Math.max(...xs) - Math.min(...xs)) + pad * 2; o.h = Math.max(1, Math.max(...ys) - Math.min(...ys)) + pad * 2;
    o.pts = pts.map(p => [(p.x - o.x) / o.w, (p.y - o.y) / o.h]);
  };
  track(ev => {
    const p = toBase(ev, page); const last = pts[pts.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) * S.ui.zoom < 1.5) return;
    pts.push(p); set(); refreshObjects();
  }, () => {
    if (pts.length < 2) { S.doc.objects = S.doc.objects.filter(x => x !== o); refreshObjects(); return; }
    set(); finishCreate(o, true);
  });
}

function finishCreate(o, keepTool = false) {
  S.ui.selection = [o.id];
  commit('Add ' + o.type); refreshObjects(); emit({ selection: true });
  hooks.afterCreate(o, keepTool);
}

export function createAt(page, pt, props, center = false) {
  const o = { id: uid(), page: page.id, rot: uprightRot(page), opacity: 1, ...props, x: pt.x, y: pt.y };
  if (center) { o.x -= o.w / 2; o.y -= o.h / 2; }
  S.doc.objects.push(o);
  finishCreate(o);
  if (o.type === 'note') emit({ focusProps: true });
  return o;
}

function createText(page, pt, extra = {}, at = null) {
  const st = S.style;
  const o = { id: uid(), page: page.id, type: 'text', text: '', x: pt.x, y: pt.y - st.size * 0.75, w: 220, h: st.size * st.lineHeight + TEXT_PAD * 2, rot: uprightRot(page),
    font: st.font, size: st.size, color: st.color, bold: st.bold, italic: st.italic, underline: st.underline, align: st.align, lineHeight: st.lineHeight, opacity: 1, bg: '', ...extra };
  S.doc.objects.push(o);
  S.ui.selection = [o.id];
  refreshObjects();
  hooks.afterCreate(o, false);
  requestAnimationFrame(() => startEditing(o.id, true, at));
  return o;
}

async function editExistingText(page, pt, { quiet = false, at = null } = {}) {
  const pageImage = !page.src && S.doc.objects.some(o => o.page === page.id && o.type === 'image' && o.w >= page.w * 0.9);
  if (!page.src) { if (pageImage) hooks.onNoText?.(page); else if (!quiet) hooks.toast('This page has no original text to edit. Use Add text instead.'); return; }
  const items = await textItems(page);
  if (!items.length) { hooks.onNoText?.(page); return; }
  const it = hitText(items, pt);
  if (!it) { if (!quiet) hooks.toast('Click directly on a line of text in the PDF.'); return; }
  if (!it.upright) { hooks.toast("Rotated text can't be edited yet. Cover it with Whiteout and add new text instead."); return; }
  const v = page.view;
  const rect = [it.x + v[0], v[3] - (it.y + it.h), it.x + it.w + v[0], v[3] - it.y].map(n => +n.toFixed(2));
  // Already editing this run? Reopen that edit instead of stacking a second one.
  const prev = S.doc.objects.find(o => o.orig && o.orig.src === page.src && o.orig.idx === page.idx && o.page === page.id && o.orig.rect.every((n, i) => Math.abs(n - rect[i]) < 0.5));
  if (prev) { startEditing(prev.id, true, at); return; }
  // Editor-only cover hides the old pixels on screen; the real text is replaced on the server when saving.
  const cy = it.y - it.size * 0.08, cb = it.y + it.size * 1.32;     // ascenders to descenders
  const cover = { id: uid(), page: page.id, type: 'whiteout', color: '#ffffff', x: it.x - 1.5, y: cy, w: it.w + 3 + it.size * 0.25, h: cb - cy, rot: 0, opacity: 1, locked: true, editorOnly: true };
  const { ink: color, bg } = sampleColors(page, it);
  cover.color = bg;
  const scan = !!S.sources.get(page.src)?.ocrPages?.has(page.idx);
  S.doc.objects.unshift(cover);               // under any highlights already on this line
  const lh = 1.2, s = it.size, m = FONT_METRICS[it.family] || FONT_METRICS.Helvetica;
  const baseline = it.y + s;   // text item top = baseline - font height
  const x = it.x - TEXT_PAD, y = baseline - TEXT_PAD - (lh * s - (m.asc + m.desc) * s) / 2 - m.asc * s;
  createText(page, { x: 0, y: 0 }, {
    text: it.str, font: it.family, size: +s.toFixed(2), color, bold: it.bold, cssFont: it.fontName, italic: false, underline: false, align: 'left', lineHeight: lh, rot: 0,
    x, y, w: it.w + TEXT_PAD * 2, h: lh * s + TEXT_PAD * 2, cover: cover.id,
    orig: { src: page.src, idx: page.idx, rect, text: it.str, x, y, size: +s.toFixed(2), family: it.family, bold: it.bold, color, scan },
  }, at);
}

// Ink and paper colour of a text run, read from the rendered page (pdf.js text content has no colour).
function sampleColors(page, it) {
  const out = { ink: '#000000', bg: '#ffffff' };
  try {
    if (displayRot(page) !== 0) return out;
    const c = pageEls.get(page.id)?.querySelector('canvas.pc'); if (!c || !c.width) return out;
    const k = c.width / page.w;
    const x0 = Math.max(0, Math.floor((it.x - 2) * k)), y0 = Math.max(0, Math.floor((it.y - 1) * k));
    const w = Math.max(2, Math.min(c.width - x0, Math.ceil((it.w + 4) * k))), h = Math.max(2, Math.min(c.height - y0, Math.ceil((it.size * 1.3 + 2) * k)));
    const d = c.getContext('2d').getImageData(x0, y0, w, h).data;
    const hex = (r, g, b) => '#' + [r, g, b].map(v => Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0')).join('');
    const border = [];
    for (let x = 0; x < w; x++) { border.push((0 * w + x) * 4, ((h - 1) * w + x) * 4); }
    for (let y = 0; y < h; y++) { border.push((y * w) * 4, (y * w + w - 1) * 4); }
    const med = ch => { const v = border.map(i => d[i + ch]).sort((a, b) => a - b); return v[v.length >> 1]; };
    const bg = [med(0), med(1), med(2)];
    out.bg = hex(...bg);
    let best = 0, bi = -1;
    for (let i = 0; i < d.length; i += 4) { const dist = Math.abs(bg[0] - d[i]) + Math.abs(bg[1] - d[i + 1]) + Math.abs(bg[2] - d[i + 2]); if (dist > best) { best = dist; bi = i; } }
    if (bi >= 0 && best > 60) out.ink = hex(d[bi] < 24 ? 0 : d[bi], d[bi + 1] < 24 ? 0 : d[bi + 1], d[bi + 2] < 24 ? 0 : d[bi + 2]);
  } catch { /* keep defaults */ }
  return out;
}
