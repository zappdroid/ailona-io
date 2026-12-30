// Modal dialogs and pop-up menus.
import { S, uid, commit, displayRot } from './state.js?v=202612302126';
import { refreshObjects, FONT_CSS, TEXT_PAD, fitAllText } from './viewer.js?v=202612302126';
import { hydrateIcons } from './icons.js?v=202612302126';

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
// Strokes are kept as points and redrawn as smooth curves (quadratic segments through midpoints),
// with width easing from pen pressure or drawing speed. Up to 3 signatures are saved in cookies:
// drawn ones as compact delta-encoded strokes, typed ones as name + style + ink.
const INKS = { k: ['Black', '#111111'], b: ['Blue', '#1a3fb0'], r: ['Red', '#c62828'], w: ['White', '#ffffff'] };
const SIG_FONTS = ["'Segoe Script','Brush Script MT','Snell Roundhand',cursive", "'Bradley Hand','Comic Sans MS',cursive", "Georgia,'Times New Roman',serif"];
const PAD_W = 500, PAD_H = 180;           // logical pad space strokes are stored in
const SIG_MAX = 3, SIG_COOKIE = 'lpsig', COOKIE_BYTES = 3800;

function drawStrokes(ctx, strokes, scale, color, base = 2.6) {
  ctx.save(); ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = ctx.fillStyle = color;
  for (const s of strokes) {
    if (!s.length) continue;
    if (s.length === 1 || (s.length === 2 && Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]) < 0.5)) {
      ctx.beginPath(); ctx.arc(s[0][0] * scale, s[0][1] * scale, base * s[0][2] * scale / 2, 0, Math.PI * 2); ctx.fill(); continue;
    }
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    let from = s[0];
    for (let i = 1; i < s.length; i++) {
      const p = s[i], to = i < s.length - 1 ? mid(p, s[i + 1]) : p;
      ctx.beginPath(); ctx.lineWidth = base * scale * (from[2] + p[2] + to[2]) / 3;
      ctx.moveTo(from[0] * scale, from[1] * scale);
      ctx.quadraticCurveTo(p[0] * scale, p[1] * scale, to[0] * scale, to[1] * scale);
      ctx.stroke(); from = to;
    }
  }
  ctx.restore();
}
function typedCanvas(name, font, color) {
  const c = document.createElement('canvas'); c.width = 1400; c.height = 300;
  const x = c.getContext('2d'); x.fillStyle = color; x.font = `italic 150px ${font}`; x.textBaseline = 'middle'; x.fillText(name, 30, 150);
  return c;
}
function sigCanvas(sig, scale = 3) {
  if (sig.t === 'type') return trim(typedCanvas(sig.name, SIG_FONTS[sig.font] || SIG_FONTS[0], INKS[sig.ink][1]));
  const c = document.createElement('canvas'); c.width = PAD_W * scale; c.height = PAD_H * scale;
  drawStrokes(c.getContext('2d'), sig.strokes, scale, INKS[sig.ink][1]);
  return trim(c, 4 * scale);
}

// Douglas–Peucker on x,y (keeps width of kept points)
function simplify(pts, eps) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    let mx = 0, mi = -1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / L; if (d > mx) { mx = d; mi = i; } }
    if (mx > eps) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
// cookie-safe varint: 64-char alphabet, 5 data bits + 1 continuation bit per char
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const putV = (out, n) => { n = n < 0 ? -n * 2 - 1 : n * 2; do { let d = n & 31; n >>>= 5; if (n) d |= 32; out.push(B64[d]); } while (n); };
function encodeStrokes(strokes) {
  const out = []; let px = 0, py = 0;
  putV(out, strokes.length);
  for (const s of strokes) {
    putV(out, s.length);
    for (const [x, y, w] of s) { const X = Math.round(x * 2), Y = Math.round(y * 2); putV(out, X - px); putV(out, Y - py); putV(out, Math.max(0, Math.min(15, Math.round((w - 0.35) * 10)))); px = X; py = Y; }
  }
  return out.join('');
}
function decodeStrokes(str) {
  let i = 0; const getV = () => { let n = 0, sh = 0, d; do { d = B64.indexOf(str[i++]); if (d < 0) throw 0; n += (d & 31) * 2 ** sh; sh += 5; } while (d & 32); return n & 1 ? -(n + 1) / 2 : n / 2; };
  const strokes = []; let px = 0, py = 0; const ns = getV();
  for (let k = 0; k < ns; k++) { const s = [], n = getV(); for (let j = 0; j < n; j++) { px += getV(); py += getV(); s.push([px / 2, py / 2, getV() / 10 + 0.35]); } strokes.push(s); }
  return strokes;
}
function sigToCookie(sig) {
  if (sig.t === 'type') return `t.${sig.ink}.${sig.font}.${encodeURIComponent(sig.name).replace(/\./g, '%2E')}`;
  for (const eps of [0.35, 0.6, 0.9, 1.3, 1.8, 2.5]) {
    const v = `d.${sig.ink}.${encodeStrokes(sig.strokes.map(s => simplify(s, eps)))}`;
    if (v.length <= COOKIE_BYTES) return v;
  }
  return null;
}
function sigFromCookie(v) {
  try {
    const [t, ink, a, ...rest] = v.split('.'); if (!INKS[ink]) return null;
    if (t === 't') return { t: 'type', ink, font: +a || 0, name: decodeURIComponent(rest.join('.')) };
    if (t === 'd') return { t: 'draw', ink, strokes: decodeStrokes(a) };
  } catch {}
  return null;
}
const readCookie = k => document.cookie.split('; ').find(c => c.startsWith(k + '='))?.slice(k.length + 1);
const writeCookie = (k, v) => { document.cookie = `${k}=${v ?? ''}; path=/; max-age=${v == null ? 0 : 60 * 60 * 24 * 400}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`; };
function loadSigs() { const r = []; for (let i = 0; i < SIG_MAX; i++) { const v = readCookie(SIG_COOKIE + i); const s = v && sigFromCookie(v); if (s) r.push(s); } return r; }
function storeSigs(list) { for (let i = 0; i < SIG_MAX; i++) { const v = list[i] ? sigToCookie(list[i]) : null; writeCookie(SIG_COOKIE + i, v); } }
function rememberSig(sig) {
  const v = sigToCookie(sig); if (!v) return false;
  const list = loadSigs().filter(s => sigToCookie(s) !== v);   // no duplicates
  list.unshift(sig); storeSigs(list.slice(0, SIG_MAX)); return true;
}

export function signatureDialog({ lead, ok, save = true } = {}) {
  let mode = 'draw', upload = null, ink = 'b';
  let strokes = [], cur = null, redraw = () => {};
  const saved = loadSigs();
  const inkBtns = Object.entries(INKS).map(([k, [n, c]]) => `<button type="button" class="ink${k === ink ? ' on' : ''}" data-ink="${k}" title="${n}" aria-label="${n} ink" style="--c:${c}"></button>`).join('');
  return modal(`<h2>Add a signature</h2><p class="lead">${esc(lead || "This places a picture of your signature. To have someone else sign with proof, use Request signatures.")}</p>
    ${saved.length ? `<div class="sigsaved"><div class="muted sigsaved-h">Saved signatures</div><div class="sigsaved-row">${saved.map((s, i) => `<div class="sigthumb${s.ink === 'w' ? ' dark' : ''}" data-use="${i}" title="Use this signature"><canvas></canvas><button type="button" class="x" data-del="${i}" title="Forget this signature" aria-label="Forget this signature">×</button></div>`).join('')}</div></div>` : ''}
    <div class="radios" style="flex-direction:row" data-noenter>
      <label style="flex:1"><input type="radio" name="sm" value="draw" checked> Draw</label>
      <label style="flex:1"><input type="radio" name="sm" value="type"> Type</label>
      <label style="flex:1"><input type="radio" name="sm" value="upload"> Upload</label>
    </div>
    <div id="smDraw"><div class="sigwrap" id="padWrap"><canvas class="sigpad" id="pad"></canvas><div class="sigline"><span>×</span></div></div>
      <div class="row" style="display:flex;justify-content:space-between;align-items:center;margin-top:8px"><span class="muted" style="font-size:12.5px">Sign with your mouse, finger or pen</span><span style="display:flex;gap:6px"><button class="ghost sm" id="undoStroke">Undo</button><button class="ghost sm" id="clear">Clear</button></span></div></div>
    <div id="smType" hidden><label class="f">Your name<input type="text" id="sigName" placeholder="Your name"></label>
      <label class="f">Style<select id="sigFont">${SIG_FONTS.map((f, i) => `<option value="${i}">${['Script', 'Handwritten', 'Serif italic'][i]}</option>`).join('')}</select></label>
      <div id="sigPreview" class="sigprev"></div></div>
    <div id="smUpload" hidden><label class="f">Image of your signature (PNG with a transparent background works best)<input type="file" id="sigFile" accept="image/*"></label></div>
    <div class="inkrow" id="inkRow"><span class="muted">Ink</span><div class="inks" data-noenter>${inkBtns}</div></div>
    <label class="chk" id="saveRow"><input type="checkbox" id="sigSave" ${save ? "checked" : ""}> Save this signature in this browser${saved.length >= SIG_MAX ? ' (replaces the oldest of 3)' : ''}</label>
    <div class="err" id="sigErr"></div>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok">${esc(ok || "Place signature")}</button></div>`, {
    onOpen(m, close) {
      const $ = s => m.querySelector(s);
      const pad = $('#pad'), wrapEl = $('#padWrap');
      const dpr = Math.min(3, Math.max(2, devicePixelRatio || 1));
      const sx = () => pad.clientWidth / PAD_W;                       // css px per logical unit
      const fit = () => { pad.width = Math.round(pad.clientWidth * dpr); pad.height = Math.round(pad.clientHeight * dpr); };
      fit();
      const c = pad.getContext('2d');
      redraw = () => { c.clearRect(0, 0, pad.width, pad.height); drawStrokes(c, cur ? [...strokes, cur] : strokes, sx() * dpr, INKS[ink][1]); };
      const logical = e => { const r = pad.getBoundingClientRect(), k = sx(); return [(e.clientX - r.left) / k, (e.clientY - r.top) / k]; };
      let last = null, lastT = 0, w = 1;
      const addPoint = e => {
        const [x, y] = logical(e);
        if (last) {
          const d = Math.hypot(x - last[0], y - last[1]); if (d < 0.6) return;
          const dt = Math.max(1, e.timeStamp - lastT), v = d / dt;          // logical units per ms
          const target = e.pointerType === 'pen' && e.pressure ? 0.45 + e.pressure * 0.9 : Math.max(0.55, Math.min(1.3, 1.3 - v * 0.35));
          w += (target - w) * 0.25;
          // light positional smoothing to remove mouse jitter
          const sx2 = last[0] + (x - last[0]) * 0.65, sy2 = last[1] + (y - last[1]) * 0.65;
          last = [sx2, sy2, w];
        } else { w = e.pointerType === 'pen' && e.pressure ? 0.45 + e.pressure * 0.9 : 1; last = [x, y, w]; }
        lastT = e.timeStamp; cur.push(last);
      };
      pad.onpointerdown = e => { e.preventDefault(); pad.setPointerCapture(e.pointerId); cur = []; last = null; addPoint(e); redraw(); };
      pad.onpointermove = e => {
        if (!cur) return;
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        (evs.length ? evs : [e]).forEach(addPoint); redraw();
      };
      pad.onpointerup = pad.onpointercancel = () => { if (cur?.length) strokes.push(cur); cur = null; last = null; redraw(); };
      $('#clear').onclick = () => { strokes = []; redraw(); };
      $('#undoStroke').onclick = () => { strokes.pop(); redraw(); };
      new ResizeObserver(() => { fit(); redraw(); }).observe(pad);

      const prev = () => { const pv = $('#sigPreview'); pv.textContent = $('#sigName').value || 'Your name'; pv.style.fontFamily = SIG_FONTS[+$('#sigFont').value]; pv.style.color = INKS[ink][1]; pv.classList.toggle('dark', ink === 'w'); };
      const setInk = k => { ink = k; m.querySelectorAll('.ink').forEach(b => b.classList.toggle('on', b.dataset.ink === k)); wrapEl.classList.toggle('dark', k === 'w'); redraw(); prev(); };
      m.querySelectorAll('.ink').forEach(b => b.onclick = () => setInk(b.dataset.ink));
      m.querySelectorAll('input[name=sm]').forEach(r => r.onchange = () => {
        mode = r.value; ['Draw', 'Type', 'Upload'].forEach(k => $('#sm' + k).hidden = k.toLowerCase() !== mode);
        $('#inkRow').hidden = $('#saveRow').hidden = mode === 'upload';
        if (mode === 'draw') { fit(); redraw(); }
        prev();
      });
      $('#sigName').oninput = prev; $('#sigFont').onchange = prev;
      $('#sigFile').onchange = e => { upload = e.target.files[0] || null; };
      prev();

      // saved signatures: click to place, × to forget
      m.querySelectorAll('.sigthumb').forEach(t => {
        const s = saved[+t.dataset.use], src = sigCanvas(s, 2), cv = t.querySelector('canvas');
        cv.width = src.width; cv.height = src.height; cv.getContext('2d').drawImage(src, 0, 0);
        t.onclick = e => {
          if (e.target.closest('[data-del]')) {
            e.stopPropagation(); saved.splice(+t.dataset.use, 1); storeSigs(saved);
            t.remove(); m.querySelectorAll('.sigthumb').forEach((n, i) => { n.dataset.use = i; n.querySelector('[data-del]').dataset.del = i; });
            if (!saved.length) m.querySelector('.sigsaved')?.remove();
            return;
          }
          const sig = saved[+t.dataset.use]; rememberSig(sig);       // move to front
          close({ canvas: sigCanvas(sig) });
        };
      });
    },
    async onSubmit(m) {
      const err = m.querySelector('#sigErr'), save = m.querySelector('#sigSave').checked;
      if (mode === 'upload') { if (!upload) { err.textContent = 'Choose an image first.'; return false; } return { file: upload }; }
      let sig;
      if (mode === 'draw') {
        if (!strokes.length) { err.textContent = 'Draw your signature first.'; return false; }
        sig = { t: 'draw', ink, strokes: strokes.map(s => s.map(p => [...p])) };
      } else {
        const name = m.querySelector('#sigName').value.trim(); if (!name) { err.textContent = 'Type your name first.'; return false; }
        sig = { t: 'type', ink, font: +m.querySelector('#sigFont').value, name };
      }
      if (save) rememberSig(sig);
      return { canvas: sigCanvas(sig) };
    },
  });
}
function trim(c, pad = 6) {
  const ctx = c.getContext('2d'); const { width: w, height: h } = c; const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 <= x0) return c;
  const out = document.createElement('canvas');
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

// ---------- Compress ----------
export const fmtSize = b => b >= 1048576 ? (b / 1048576).toFixed(b >= 10485760 ? 0 : 1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
export function compressDialog(size, estimate) {
  const est = v => v === 'target' ? '' : `<em class="est" data-est="${v}"><i class="spin sm"></i></em>`;
  const opt = (v, t, d, on) => `<label><input type="radio" name="cl" value="${v}" ${on ? 'checked' : ''}><span class="grow"><b>${t}</b><small>${d}</small></span>${est(v)}</label>`;
  const sugg = Math.max(100, Math.round(size / 1024 / 20 / 50) * 50);
  return modal(`<h2>Compress PDF</h2><p class="lead">Photos are resampled to what the page really needs and re-encoded; text, vector graphics and links stay sharp and untouched. Your file is ${fmtSize(size)}.</p>
    <div class="radios" data-noenter>
      ${opt('recommended', 'Recommended', 'Very small file, sharp on screens, phones and office prints.', true)}
      ${opt('strong', 'Strong', 'Smallest file. Slightly softer photos when you zoom in a lot. Best for email and WhatsApp.')}
      ${opt('basic', 'Basic', 'Gentle. Keeps near-print photo quality.')}
      ${opt('target', 'Exact size', 'Gets as close to a size limit as possible (for portals with an upload cap).')}
    </div>
    <div class="grid2" id="clT" hidden><label class="f">Maximum size<input type="number" id="clN" min="20" step="any" value="${sugg}"></label>
    <label class="f">Unit<select id="clU"><option value="1024">KB</option><option value="1048576">MB</option></select></label></div>
    <div class="err" id="clErr"></div>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok" autofocus>Compress</button></div>`, {
    onOpen(m) {
      estimate?.then(r => {
        m.querySelectorAll('[data-est]').forEach(el => {
          const after = r?.levels?.[el.dataset.est];
          if (after == null) { el.innerHTML = '<small>—</small>'; return; }
          const pct = Math.round(100 - 100 * after / size);
          el.innerHTML = pct < 1 ? '<b class="none">No gain</b><small>already compact</small>'
            : `<b>−${pct}%</b><small>${fmtSize(size)} → ${fmtSize(after)}</small><small>≈ ${fmtSize(after / size * 1048576)} per 1 MB</small>`;
        });
      });
      m.querySelector('.radios').onchange = () => { m.querySelector('#clT').hidden = m.querySelector('[name=cl]:checked').value !== 'target'; }; },
    onSubmit(m) {
      const v = m.querySelector('[name=cl]:checked').value;
      if (v !== 'target') return { level: v };
      const t = parseFloat(m.querySelector('#clN').value) * +m.querySelector('#clU').value;
      if (!(t >= 20 * 1024)) { m.querySelector('#clErr').textContent = 'Enter a size of at least 20 KB.'; return false; }
      return { target: t };
    },
  });
}
export function compressResultDialog(before, after, info, target) {
  const pct = Math.round(100 - 100 * after / before);
  const lead = info.kept_original
    ? 'This PDF is already as lean as it gets without visibly hurting quality (it has no large photos to shrink), so the original is kept.'
    : target && !info.fits
      ? `This is the smallest it can get while staying readable. It is still above ${fmtSize(target)}, because most of the file is text, fonts or vector graphics rather than photos.`
      : `${pct}% smaller. Photos were resampled to ${info.dpi} dpi on the page; text stays fully sharp, selectable and searchable.`;
  return modal(`<h2>${info.kept_original ? 'Nothing to shrink' : 'Compressed'}</h2>
    <div class="csize"><div><small>Before</small><b>${fmtSize(before)}</b></div><span class="carr">→</span><div class="after"><small>After</small><b>${fmtSize(after)}</b></div></div>
    <p class="lead">${lead}</p>
    <div class="actions"><button class="ghost" data-res="cancel">Close</button>${info.kept_original ? '' : '<button class="primary" data-res="ok" autofocus><span data-icon="download" data-size="16"></span> Download</button>'}</div>`);
}
