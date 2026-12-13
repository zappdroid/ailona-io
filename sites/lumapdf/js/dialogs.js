// Modal dialogs and pop-up menus.
import { S, uid, commit, displayRot } from './state.js?v=202612140121';
import { refreshObjects, FONT_CSS, TEXT_PAD, fitAllText } from './viewer.js?v=202612140121';
import { hydrateIcons } from './icons.js?v=202612140121';

const wrap = () => document.getElementById('modalWrap');
const box = () => document.getElementById('modal');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function modal(html, { onOpen, onSubmit } = {}) {
  return new Promise(resolve => {
    const w = wrap(), m = box();
    m.innerHTML = html; hydrateIcons(m); w.hidden = false;
    const close = v => { w.hidden = true; m.innerHTML = ''; document.removeEventListener('keydown', key, true); resolve(v); };
    const submit = async () => {
      if (!onSubmit) return close(true);
      const r = await onSubmit(m);
      if (r !== false && r !== undefined) close(r);
    };
    const key = e => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'TEXTAREA' && !e.target.closest('[data-noenter]')) { e.preventDefault(); e.stopPropagation(); submit(); }
    };
    document.addEventListener('keydown', key, true);
    m.onclick = e => {
      const b = e.target.closest('[data-res]'); if (!b) return;
      if (b.dataset.res === 'ok') submit(); else close(null);
    };
    w.onclick = e => { if (e.target === w) close(null); };
    onOpen?.(m, close);
    setTimeout(() => m.querySelector('[autofocus]')?.focus(), 30);
  });
}

export function confirmBox(title, text, ok = 'OK', danger = false) {
  return modal(`<h2>${esc(title)}</h2><p class="lead">${esc(text)}</p><div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary ${danger ? 'danger' : ''}" data-res="ok" autofocus>${esc(ok)}</button></div>`);
}

export function askPassword(wrong) {
  return modal(`<h2>Password required</h2><p class="lead">${wrong ? 'That password did not work. Try again.' : 'This PDF is protected. Enter its password to open it.'}</p>
    <label class="f">Password<input type="password" id="pw" autofocus autocomplete="off"></label>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok">Open</button></div>`,
  { onSubmit: m => m.querySelector('#pw').value });
}

// ---------- menus ----------
export function menu(anchor, items) {
  const m = document.getElementById('menu');
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : `<button data-i="${i}">${it.icon ? `<span data-icon="${it.icon}" data-size="16"></span>` : ''}${esc(it.label)}${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</button>`).join('');
  hydrateIcons(m); m.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw)) + 'px';
  m.style.top = (r.bottom + mh + 8 > innerHeight ? r.top - mh - 6 : r.bottom + 6) + 'px';
  const close = () => { m.hidden = true; document.removeEventListener('pointerdown', out, true); };
  const out = e => { if (!m.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('pointerdown', out, true));
  m.onclick = e => { const b = e.target.closest('button[data-i]'); if (!b) return; close(); items[+b.dataset.i].run(); };
}

// ---------- signature ----------
export function signatureDialog() {
  let mode = 'draw', drawn = false, upload = null;
  return modal(`<h2>Add a signature</h2><p class="lead">This places an image of your signature. It is not a certificate-based digital signature.</p>
    <div class="radios" style="flex-direction:row" data-noenter>
      <label style="flex:1"><input type="radio" name="sm" value="draw" checked> Draw</label>
      <label style="flex:1"><input type="radio" name="sm" value="type"> Type</label>
      <label style="flex:1"><input type="radio" name="sm" value="upload"> Upload</label>
    </div>
    <div id="smDraw"><canvas class="sigpad" id="pad"></canvas><div class="row" style="display:flex;justify-content:space-between;margin-top:8px"><span class="muted" style="font-size:12.5px">Sign with your mouse, finger or pen</span><button class="ghost sm" id="clear">Clear</button></div></div>
    <div id="smType" hidden><label class="f">Your name<input type="text" id="sigName" placeholder="Your name"></label>
      <label class="f">Style<select id="sigFont"><option value="'Segoe Script','Brush Script MT','Snell Roundhand',cursive">Script</option><option value="'Bradley Hand','Comic Sans MS',cursive">Handwritten</option><option value="Georgia,'Times New Roman',serif">Serif italic</option></select></label>
      <div id="sigPreview" style="height:70px;border-radius:10px;background:#fff;color:#1a2a6c;display:grid;place-items:center;font-size:38px;font-style:italic;overflow:hidden"></div></div>
    <div id="smUpload" hidden><label class="f">Image of your signature (PNG with a transparent background works best)<input type="file" id="sigFile" accept="image/*"></label></div>
    <label class="f" style="margin-top:12px">Ink color<input type="color" id="ink" value="#1a2a6c"></label>
    <div class="err" id="sigErr"></div>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok">Place signature</button></div>`, {
    onOpen(m) {
      const pad = m.querySelector('#pad'); const dpr = 2;
      pad.width = pad.clientWidth * dpr; pad.height = pad.clientHeight * dpr;
      const c = pad.getContext('2d'); c.lineCap = c.lineJoin = 'round';
      let last = null;
      const pt = e => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr]; };
      pad.onpointerdown = e => { pad.setPointerCapture(e.pointerId); last = pt(e); drawn = true; };
      pad.onpointermove = e => {
        if (!last) return; const p = pt(e);
        c.strokeStyle = m.querySelector('#ink').value; c.lineWidth = 2.6 * dpr * (e.pressure && e.pointerType === 'pen' ? 0.5 + e.pressure : 1);
        c.beginPath(); c.moveTo(...last); c.lineTo(...p); c.stroke(); last = p;
      };
      pad.onpointerup = () => { last = null; };
      m.querySelector('#clear').onclick = () => { c.clearRect(0, 0, pad.width, pad.height); drawn = false; };
      const prev = () => { const pv = m.querySelector('#sigPreview'); pv.textContent = m.querySelector('#sigName').value || 'Your name'; pv.style.fontFamily = m.querySelector('#sigFont').value; pv.style.color = m.querySelector('#ink').value; };
      m.querySelectorAll('input[name=sm]').forEach(r => r.onchange = () => {
        mode = r.value; ['Draw', 'Type', 'Upload'].forEach(k => m.querySelector('#sm' + k).hidden = k.toLowerCase() !== mode); prev();
      });
      m.querySelector('#sigName').oninput = prev; m.querySelector('#sigFont').onchange = prev; m.querySelector('#ink').oninput = prev;
      m.querySelector('#sigFile').onchange = e => { upload = e.target.files[0] || null; };
      prev();
    },
    async onSubmit(m) {
      const err = m.querySelector('#sigErr');
      if (mode === 'upload') { if (!upload) { err.textContent = 'Choose an image first.'; return false; } return { file: upload }; }
      let src;
      if (mode === 'draw') { if (!drawn) { err.textContent = 'Draw your signature first.'; return false; } src = m.querySelector('#pad'); }
      else {
        const name = m.querySelector('#sigName').value.trim(); if (!name) { err.textContent = 'Type your name first.'; return false; }
        src = document.createElement('canvas'); src.width = 1400; src.height = 300;
        const c = src.getContext('2d'); c.fillStyle = m.querySelector('#ink').value; c.font = `italic 150px ${m.querySelector('#sigFont').value}`; c.textBaseline = 'middle'; c.fillText(name, 30, 150);
      }
      return { canvas: trim(src) };
    },
  });
}
function trim(c) {
  const ctx = c.getContext('2d'); const { width: w, height: h } = c; const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 <= x0) return c;
  const pad = 6, out = document.createElement('canvas');
  out.width = x1 - x0 + pad * 2; out.height = y1 - y0 + pad * 2;
  out.getContext('2d').drawImage(c, x0 - pad, y0 - pad, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

// ---------- page ranges ----------
export function parseRanges(str, total) {
  const groups = [];
  for (const part of String(str).split(/[,;]/)) {
    const s = part.trim(); if (!s) continue;
    const m = s.match(/^(\d+)?\s*-\s*(\d+)?$/);
    let a, b;
    if (m) { a = m[1] ? +m[1] : 1; b = m[2] ? +m[2] : total; } else if (/^\d+$/.test(s)) { a = b = +s; } else return null;
    if (a < 1 || b > total || a > b) return null;
    groups.push([...Array(b - a + 1).keys()].map(k => a - 1 + k));
  }
  return groups.length ? groups : null;
}
const rangeHelp = n => `Examples: <b>1-3, 5, 8-</b>. The document has ${n} page${n === 1 ? '' : 's'}.`;

// ---------- helpers for generated text ----------
const measure = (() => { const c = document.createElement('canvas').getContext('2d'); return (text, font, size, bold) => { c.font = `${bold ? '700 ' : ''}${size}px ${FONT_CSS[font]}`; return c.measureText(text).width; }; })();
function placeOnDisplay(page, cx, cy) {   // display-space point -> base-space point
  const R = displayRot(page); const dw = R % 180 ? page.h : page.w, dh = R % 180 ? page.w : page.h;
  const a = -R * Math.PI / 180, vx = cx - dw / 2, vy = cy - dh / 2;
  return { x: page.w / 2 + vx * Math.cos(a) - vy * Math.sin(a), y: page.h / 2 + vx * Math.sin(a) + vy * Math.cos(a), dw, dh, up: (360 - R) % 360 };
}

// ---------- watermark ----------
export function watermarkDialog(readImage) {
  const n = S.doc.pages.length;
  return modal(`<h2>Watermark</h2><p class="lead">Adds a watermark you can still move or restyle before downloading.</p>
    <div class="radios" style="flex-direction:row" data-noenter><label style="flex:1"><input type="radio" name="wk" value="text" checked> Text</label><label style="flex:1"><input type="radio" name="wk" value="image"> Image</label></div>
    <div id="wmText"><label class="f">Text<input type="text" id="wmt" value="CONFIDENTIAL" autofocus></label>
      <div class="grid2"><label class="f">Font<select id="wmf"><option value="Helvetica">Helvetica</option><option value="Times">Times</option><option value="Courier">Courier</option></select></label><label class="f">Size (pt)<input type="number" id="wms" value="64" min="6" max="300"></label></div>
      <div class="grid2"><label class="f">Color<input type="color" id="wmc" value="#e5484d"></label><label class="f">&nbsp;<span class="chk"><input type="checkbox" id="wmb" checked> Bold</span></label></div></div>
    <div id="wmImg" hidden><label class="f">Image<input type="file" id="wmi" accept="image/*"></label><label class="f">Width (% of page)<input type="number" id="wmw" value="50" min="5" max="100"></label></div>
    <div class="grid2"><label class="f">Angle (°)<input type="number" id="wma" value="45" step="5"></label><label class="f">Opacity %<input type="number" id="wmo" value="25" min="5" max="100"></label></div>
    <label class="f">Pages<input type="text" id="wmp" value="all"><small class="muted">${rangeHelp(n)} Or <b>all</b>.</small></label>
    <label class="chk"><input type="checkbox" id="wmr" checked> Replace the existing watermark</label>
    <div class="err" id="wmErr"></div>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok">Add watermark</button></div>`, {
    onOpen(m) { m.querySelectorAll('input[name=wk]').forEach(r => r.onchange = () => { m.querySelector('#wmText').hidden = r.value !== 'text'; m.querySelector('#wmImg').hidden = r.value === 'text'; }); },
    async onSubmit(m) {
      const v = id => m.querySelector('#' + id); const err = v('wmErr');
      const kind = m.querySelector('input[name=wk]:checked').value;
      const sel = v('wmp').value.trim().toLowerCase();
      const idx = sel === 'all' || !sel ? [...Array(n).keys()] : (parseRanges(sel, n) || []).flat();
      if (!idx.length) { err.textContent = 'Check the page range.'; return false; }
      const angle = +v('wma').value || 0, op = Math.max(5, Math.min(100, +v('wmo').value || 25)) / 100;
      let asset = null, im = null;
      if (kind === 'image') {
        const f = v('wmi').files[0]; if (!f) { err.textContent = 'Choose an image.'; return false; }
        im = await readImage(f); asset = im.assetId;
      }
      if (v('wmr').checked) S.doc.objects = S.doc.objects.filter(o => o.group !== 'wm');
      for (const i of idx) {
        const p = S.doc.pages[i];
        const R = displayRot(p); const dw = R % 180 ? p.h : p.w, dh = R % 180 ? p.w : p.h;
        const c = placeOnDisplay(p, dw / 2, dh / 2);
        if (kind === 'text') {
          const size = +v('wms').value || 64, font = v('wmf').value, bold = v('wmb').checked, text = v('wmt').value || 'WATERMARK';
          const w = measure(text, font, size, bold) + TEXT_PAD * 2 + 4, h = size * 1.2 + TEXT_PAD * 2;
          S.doc.objects.push({ id: uid(), page: p.id, type: 'text', group: 'wm', text, font, size, bold, italic: false, underline: false, color: v('wmc').value, align: 'center', lineHeight: 1.2, bg: '', x: c.x - w / 2, y: c.y - h / 2, w, h, rot: (c.up - angle + 720) % 360, opacity: op });
        } else {
          const w = dw * (Math.max(5, Math.min(100, +v('wmw').value || 50)) / 100), h = w * im.h / im.w;
          S.doc.objects.push({ id: uid(), page: p.id, type: 'image', group: 'wm', asset, x: c.x - w / 2, y: c.y - h / 2, w, h, rot: (c.up - angle + 720) % 360, opacity: op });
        }
      }
      commit('Watermark'); refreshObjects(); requestAnimationFrame(fitAllText);
      return true;
    },
  });
}

// ---------- page numbers, headers and footers ----------
export function pageNumbersDialog() {
  const n = S.doc.pages.length;
  let pos = 'bc';
  const existing = S.doc.objects.filter(o => o.group === 'pn').length;
  return modal(`<h2>Page numbers, headers and footers</h2><p class="lead">Use <b>{n}</b> for the page number and <b>{total}</b> for the page count. Numbers update if you reorder pages.</p>
    <label class="f">Text<select id="pnPreset"><option value="{n}">1</option><option value="Page {n}">Page 1</option><option value="Page {n} of {total}" selected>Page 1 of 9</option><option value="{n} / {total}">1 / 9</option><option value="custom">Custom text…</option></select></label>
    <label class="f" id="pnCustomWrap" hidden>Custom text<input type="text" id="pnCustom" value="Confidential · page {n}"></label>
    <label class="f">Position</label>
    <div class="posgrid" id="pnPos" data-noenter>${['tl', 'tc', 'tr', 'bl', 'bc', 'br'].map(p => `<button data-p="${p}" class="${p === pos ? 'on' : ''}">${{ tl: 'Top left', tc: 'Top center', tr: 'Top right', bl: 'Bottom left', bc: 'Bottom center', br: 'Bottom right' }[p]}</button>`).join('')}</div>
    <div class="grid2" style="margin-top:12px"><label class="f">Start at<input type="number" id="pnStart" value="1" min="0"></label><label class="f">Margin (pt)<input type="number" id="pnMargin" value="28" min="0"></label></div>
    <div class="grid2"><label class="f">Size (pt)<input type="number" id="pnSize" value="10" min="4" max="72"></label><label class="f">Color<input type="color" id="pnColor" value="#444444"></label></div>
    <div class="grid2"><label class="f">Font<select id="pnFont"><option>Helvetica</option><option>Times</option><option>Courier</option></select></label><label class="f">Pages<input type="text" id="pnPages" value="all"></label></div>
    <small class="muted">${rangeHelp(n)}</small>
    ${existing ? `<label class="chk" style="margin-top:12px"><input type="checkbox" id="pnRepl" checked> Replace the ${existing} existing page numbers</label>` : ''}
    <div class="err" id="pnErr"></div>
    <div class="actions">${existing ? '<button class="ghost danger" id="pnRemove" style="margin-right:auto">Remove all</button>' : ''}<button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok">Apply</button></div>`, {
    onOpen(m, close) {
      m.querySelector('#pnPos').onclick = e => { const b = e.target.closest('button'); if (!b) return; pos = b.dataset.p; m.querySelectorAll('#pnPos button').forEach(x => x.classList.toggle('on', x === b)); };
      m.querySelector('#pnPreset').onchange = e => { m.querySelector('#pnCustomWrap').hidden = e.target.value !== 'custom'; };
      m.querySelector('#pnRemove')?.addEventListener('click', () => { S.doc.objects = S.doc.objects.filter(o => o.group !== 'pn'); commit('Remove page numbers'); refreshObjects(); close(true); });
    },
    onSubmit(m) {
      const v = id => m.querySelector('#' + id);
      const tpl = v('pnPreset').value === 'custom' ? v('pnCustom').value : v('pnPreset').value;
      const sel = v('pnPages').value.trim().toLowerCase();
      const idx = sel === 'all' || !sel ? [...Array(n).keys()] : (parseRanges(sel, n) || []).flat();
      if (!idx.length) { v('pnErr').textContent = 'Check the page range.'; return false; }
      if (!tpl.trim()) { v('pnErr').textContent = 'Enter the text to show.'; return false; }
      if (!v('pnRepl') || v('pnRepl').checked) S.doc.objects = S.doc.objects.filter(o => o.group !== 'pn');
      const size = +v('pnSize').value || 10, margin = +v('pnMargin').value || 0, font = v('pnFont').value, start = +v('pnStart').value || 0;
      const nOffset = start - 1 - idx[0];
      const boxW = 220, h = size * 1.2 + TEXT_PAD * 2;
      for (const i of idx) {
        const p = S.doc.pages[i];
        const R = displayRot(p); const dw = R % 180 ? p.h : p.w, dh = R % 180 ? p.w : p.h;
        const cx = pos[1] === 'l' ? margin + boxW / 2 - TEXT_PAD : pos[1] === 'r' ? dw - margin - boxW / 2 + TEXT_PAD : dw / 2;
        const cy = pos[0] === 't' ? margin + h / 2 : dh - margin - h / 2;
        const c = placeOnDisplay(p, cx, cy);
        S.doc.objects.push({ id: uid(), page: p.id, type: 'text', group: 'pn', tpl, nOffset, text: '', font, size, bold: false, italic: false, underline: false, color: v('pnColor').value, align: pos[1] === 'l' ? 'left' : pos[1] === 'r' ? 'right' : 'center', lineHeight: 1.2, bg: '', x: c.x - boxW / 2, y: c.y - h / 2, w: boxW, h, rot: c.up, opacity: 1 });
      }
      commit('Page numbers'); refreshObjects();
      return true;
    },
  });
}

// ---------- split ----------
export function splitDialog() {
  const n = S.doc.pages.length; const sel = S.ui.pageSel.length;
  return modal(`<h2>Split PDF</h2><p class="lead">Each part includes your edits. Several parts download together as a ZIP file.</p>
    <div class="radios" data-noenter>
      <label><input type="radio" name="sp" value="ranges" checked><div>By page ranges<small>Each range becomes its own PDF.</small><input type="text" id="spRanges" value="1-${Math.max(1, Math.ceil(n / 2))}${n > 1 ? `, ${Math.ceil(n / 2) + 1}-${n}` : ''}" style="margin-top:8px"></div></label>
      <label><input type="radio" name="sp" value="every"><div>Every N pages<small>Fixed-size parts.</small><input type="number" id="spEvery" value="1" min="1" max="${n}" style="margin-top:8px;width:100px"></div></label>
      <label><input type="radio" name="sp" value="selected" ${sel ? '' : 'disabled'}><div>Selected pages only<small>${sel ? `${sel} page${sel === 1 ? '' : 's'} selected in the sidebar, saved as one PDF.` : 'Select pages in the sidebar first (Ctrl/Shift-click).'}</small></div></label>
    </div>
    <small class="muted">${rangeHelp(n)}</small><div class="err" id="spErr"></div>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok">Split</button></div>`, {
    onSubmit(m) {
      const mode = m.querySelector('input[name=sp]:checked').value; const err = m.querySelector('#spErr');
      if (mode === 'ranges') { const g = parseRanges(m.querySelector('#spRanges').value, n); if (!g) { err.textContent = 'Check the page ranges.'; return false; } return g; }
      if (mode === 'every') { const k = Math.max(1, Math.round(+m.querySelector('#spEvery').value || 1)); const g = []; for (let i = 0; i < n; i += k) g.push([...Array(Math.min(k, n - i)).keys()].map(j => i + j)); return g; }
      return [S.ui.pageSel.map(id => S.doc.pages.findIndex(p => p.id === id)).filter(i => i >= 0).sort((a, b) => a - b)];
    },
  });
}

// ---------- pages to images ----------
export function imagesDialog() {
  const n = S.doc.pages.length;
  return modal(`<h2>Save pages as images</h2><p class="lead">Every page is rendered with your edits. Several images download together as a ZIP file.</p>
    <div class="grid2"><label class="f">Format<select id="imF"><option value="png">PNG (sharp, larger)</option><option value="jpg">JPG (smaller)</option></select></label>
    <label class="f">Resolution<select id="imD"><option value="72">72 dpi (screen)</option><option value="150" selected>150 dpi</option><option value="300">300 dpi (print)</option></select></label></div>
    <label class="f">Pages<input type="text" id="imP" value="all"><small class="muted">${rangeHelp(n)} Or <b>all</b>.</small></label><div class="err" id="imErr"></div>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok">Save images</button></div>`, {
    onSubmit(m) {
      const s = m.querySelector('#imP').value.trim().toLowerCase();
      const idx = s === 'all' || !s ? [...Array(n).keys()] : (parseRanges(s, n) || []).flat();
      if (!idx.length) { m.querySelector('#imErr').textContent = 'Check the page range.'; return false; }
      return { format: m.querySelector('#imF').value, dpi: +m.querySelector('#imD').value, indices: [...new Set(idx)] };
    },
  });
}

export function blankSizeDialog() {
  return modal(`<h2>Insert blank page</h2>
    <label class="f">Size<select id="bs" autofocus><option value="same">Same as current page</option><option value="a4">A4 portrait</option><option value="a4l">A4 landscape</option><option value="letter">US Letter portrait</option><option value="letterl">US Letter landscape</option></select></label>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok">Insert</button></div>`,
  { onSubmit: m => m.querySelector('#bs').value });
}
