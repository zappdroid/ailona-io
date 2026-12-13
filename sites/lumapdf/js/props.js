// Right-hand panel: properties of the selection, or defaults for the active tool.
import { S, emit, commit, selected, objById, pageById, pageIndex, displayRot } from './state.js?v=202612140139';
import { refreshObjects, fitTextHeight, deleteSelection, duplicateSelection, uniqueFieldName } from './viewer.js?v=202612140139';
import { icon } from './icons.js?v=202612140139';

let panel;
export const hooks = { replaceImage: null, toast: () => {} };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const r1 = n => Math.round(n * 10) / 10;

const HL = ['#ffe14d', '#7cf29a', '#7cc8ff', '#ff9ad5', '#ffb35c'];
const MARK = ['#e5484d', '#1f6feb', '#16181d', '#2da44e', '#bf3989'];
const NOTE = ['#ffc83d', '#7cc8ff', '#7cf29a', '#ff9ad5', '#ff8a68'];
const TOOL_TYPE = { text: 'text', edittext: 'text', rect: 'rect', ellipse: 'ellipse', line: 'line', arrow: 'arrow', pen: 'pen', highlight: 'highlight', underline: 'underline', strike: 'strike', note: 'note', whiteout: 'whiteout' };

export function initProps(el) {
  panel = el;
  panel.addEventListener('input', e => apply(e.target, false));
  panel.addEventListener('change', e => apply(e.target, true));
  panel.addEventListener('click', onClick);
}

function targets() {
  const sel = selected();
  return sel.length ? sel : null;
}

function readValue(el) {
  const t = el.dataset.t;
  if (el.type === 'checkbox') return el.checked;
  if (t === 'num') { const v = parseFloat(el.value); return Number.isFinite(v) ? v : null; }
  if (t === 'lines') return el.value.split('\n').map(s => s.trim()).filter(Boolean);
  return el.value;
}

function setKey(o, k, v) {
  if (v === null) return;
  switch (k) {
    case 'opacityPct': o.opacity = Math.max(0, Math.min(100, v)) / 100; break;
    case 'nofill': o.fill = v ? '' : (o._fill || '#5ff6ec'); break;
    case 'nostroke': o.stroke = v ? '' : (o._stroke || '#e5484d'); break;
    case 'nobg': o.bg = v ? '' : (o._bg || '#fff3b0'); break;
    case 'fill': o.fill = v; o._fill = v; break;
    case 'stroke': o.stroke = v; o._stroke = v; break;
    case 'bg': o.bg = v; if (o.type === 'text') o._bg = v; break;
    case 'w': case 'h': o[k] = Math.max(2, v); break;
    case 'size': o.size = Math.max(4, Math.min(400, v)); break;
    case 'dest': o.dest = Math.max(0, Math.min(S.doc.pages.length, Math.round(v))); if (o.dest) o.url = ''; break;
    case 'url': o.url = v.trim(); if (o.url) o.dest = 0; break;
    case 'radioValue': o.value = v; if (v) S.doc.objects.forEach(q => { if (q !== o && q.type === 'field' && q.ftype === 'radio' && q.group === o.group) q.value = false; }); break;
    default: o[k] = v;
  }
}

function apply(el, final) {
  const k = el.dataset.k; if (!k) return;
  if (el.dataset.t === 'name') {             // field names must stay unique
    if (!final) return;
    const o = targets()?.[0]; if (!o) return;
    const v = el.value.trim().replace(/[.]/g, '_') || o.name;
    const clash = S.doc.objects.some(q => q !== o && q.type === 'field' && q.name === v) || S.formWidgets.some(w => w.name === v);
    o.name = clash ? uniqueFieldName(v) : v;
    if (clash) hooks.toast(`That name is taken, so this field is called ${o.name}.`);
    commit('Rename field'); refreshObjects(); render(); return;
  }
  const v = readValue(el);
  const list = targets();
  if (!list) {
    if (k in S.style || ['size', 'font', 'color', 'bold', 'italic', 'underline', 'align', 'lineHeight'].includes(k)) S.style[k] = v;
    else if (k === 'opacityPct') S.style.opacity = v / 100;
    else if (k === 'nofill') S.style.fill = v ? '' : '#5ff6ec';
    else if (k.startsWith('meta.')) { S.doc.meta[k.slice(5)] = v; if (final) commit('Document properties'); }
    return;
  }
  list.forEach(o => setKey(o, k, v));
  list.forEach(o => { if (o.type === 'text' && ['size', 'font', 'lineHeight', 'bold', 'italic', 'w', 'text'].includes(k)) requestAnimationFrame(() => fitTextHeight(o)); });
  refreshObjects();
  if (final) { commit('Change ' + k); if (['nofill', 'nostroke', 'nobg', 'url', 'dest', 'radioValue'].includes(k)) render(); }
}

function onClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  const list = targets();
  const { k, v, pa } = b.dataset;
  if (k) {                                   // toggles and segmented controls
    const val = v !== undefined ? v : undefined;
    if (!list) { S.style[k] = val !== undefined ? val : !S.style[k]; }
    else list.forEach(o => { o[k] = val !== undefined ? val : !o[k]; if (o.type === 'text') requestAnimationFrame(() => fitTextHeight(o)); });
    if (list) { refreshObjects(); commit('Change ' + k); }
    render(); return;
  }
  if (b.dataset.sw) {
    const key = b.dataset.swk;
    if (!list) S.style[key === 'color' ? (b.dataset.kind || 'hlColor') : key] = b.dataset.sw;
    else { list.forEach(o => o[key] = b.dataset.sw); refreshObjects(); commit('Color'); }
    render(); return;
  }
  if (!pa || !list) return;
  if (pa === 'delete') deleteSelection();
  if (pa === 'dup') duplicateSelection();
  if (pa === 'front' || pa === 'back') {
    const ids = new Set(list.map(o => o.id));
    const rest = S.doc.objects.filter(o => !ids.has(o.id));
    S.doc.objects = pa === 'front' ? [...rest, ...list] : [...list, ...rest];
    commit('Arrange'); refreshObjects();
  }
  if (pa.startsWith('align')) alignObjects(pa.slice(5));
  if (pa === 'replace') hooks.replaceImage?.(list[0]);
  if (pa === 'aspect') { const o = list[0]; const a = S.assets.get(o.asset); if (a) { o.h = o.w * a.h / a.w; refreshObjects(); commit('Reset aspect'); } }
  if (pa === 'rot90') { list.forEach(o => o.rot = ((o.rot || 0) + 90) % 360); refreshObjects(); commit('Rotate'); render(); }
  render();
}

function alignObjects(how) {
  const list = targets(); if (!list || list.length < 2) return;
  const x0 = Math.min(...list.map(o => o.x)), x1 = Math.max(...list.map(o => o.x + o.w));
  const y0 = Math.min(...list.map(o => o.y)), y1 = Math.max(...list.map(o => o.y + o.h));
  list.forEach(o => {
    if (how === 'L') o.x = x0; if (how === 'R') o.x = x1 - o.w; if (how === 'C') o.x = (x0 + x1) / 2 - o.w / 2;
    if (how === 'T') o.y = y0; if (how === 'B') o.y = y1 - o.h; if (how === 'M') o.y = (y0 + y1) / 2 - o.h / 2;
  });
  commit('Align'); refreshObjects();
}

// ---------- control builders ----------
const num = (k, label, v, step = 1, extra = '') => `<label class="f">${label}<input type="number" data-k="${k}" data-t="num" step="${step}" value="${v ?? ''}" ${extra}></label>`;
const txt = (k, label, v, ph = '', t = 'text') => `<label class="f">${label}<input type="${t}" data-k="${k}" value="${esc(v)}" placeholder="${esc(ph)}" spellcheck="false"></label>`;
const color = (k, v) => `<input type="color" data-k="${k}" value="${v && v.startsWith('#') && v.length === 7 ? v : '#000000'}">`;
const chk = (k, label, on) => `<label class="chk"><input type="checkbox" data-k="${k}" ${on ? 'checked' : ''}> ${label}</label>`;
const sel = (k, label, v, opts) => `<label class="f">${label}<select data-k="${k}">${opts.map(([a, b]) => `<option value="${esc(a)}" ${String(a) === String(v) ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>`;
const range = (k, label, v, min, max, step = 1) => `<label class="f">${label} <input type="range" data-k="${k}" data-t="num" min="${min}" max="${max}" step="${step}" value="${v}"></label>`;
const swatches = (key, list, cur, kind = '') => `<div class="swatches">${list.map(c => `<button class="sw ${c === cur ? 'on' : ''}" style="background:${c}" data-sw="${c}" data-swk="${key}" data-kind="${kind}" title="${c}"></button>`).join('')}</div>`;

function textControls(o) {
  return `
    <div class="row">${sel('font', 'Font', o.font, [['Helvetica', 'Helvetica / Arial'], ['Times', 'Times'], ['Courier', 'Courier']])}</div>
    <div class="row">${num('size', 'Size (pt)', r1(o.size), 0.5, 'min="4" max="400"')}<label class="f">Color<span class="row" style="margin:0">${color('color', o.color)}</span></label></div>
    <div class="row">
      <div class="seg" style="flex:1">
        <button data-k="bold" class="${o.bold ? 'on' : ''}" title="Bold">${icon('bold', 16)}</button>
        <button data-k="italic" class="${o.italic ? 'on' : ''}" title="Italic">${icon('italic', 16)}</button>
        <button data-k="underline" class="${o.underline ? 'on' : ''}" title="Underline">${icon('under', 16)}</button>
      </div>
      <div class="seg" style="flex:1">
        ${['left', 'center', 'right'].map((a, i) => `<button data-k="align" data-v="${a}" class="${(o.align || 'left') === a ? 'on' : ''}" title="Align ${a}">${icon(['al', 'ac', 'ar'][i], 16)}</button>`).join('')}
      </div>
    </div>
    <div class="row">${num('lineHeight', 'Line spacing', o.lineHeight ?? 1.25, 0.05, 'min="0.8" max="3"')}</div>`;
}

function shapeControls(o, isNone) {
  const st = o.type === 'rect' || o.type === 'ellipse';
  return `
    <h4>Stroke</h4>
    <div class="row">${color('stroke', o.stroke || '#e5484d')}${num('strokeWidth', '', o.strokeWidth ?? 2, 0.5, 'min="0" max="40"')}</div>
    ${st && !isNone ? chk('nostroke', 'No outline', !o.stroke) : ''}
    ${st ? `<h4>Fill</h4><div class="row">${color('fill', o.fill || '#5ff6ec')}${chk('nofill', 'No fill', !o.fill)}</div>` : ''}
    ${o.type === 'rect' ? `<div class="row">${num('radius', 'Corner radius', o.radius || 0, 1, 'min="0"')}</div>` : ''}`;
}

function common(o) {
  return `
    <h4>Position (pt)</h4>
    <div class="row">${num('x', 'X', r1(o.x), 1)}${num('y', 'Y', r1(o.y), 1)}</div>
    <div class="row">${num('w', 'Width', r1(o.w), 1)}${o.type === 'text' ? `<label class="f">Height<input type="text" value="auto" disabled></label>` : num('h', 'Height', r1(o.h), 1)}</div>
    ${o.type === 'note' ? '' : `<div class="row">${num('rot', 'Rotation (°)', o.rot || 0, 1)}${o.type === 'field' ? '' : num('opacityPct', 'Opacity %', Math.round((o.opacity ?? 1) * 100), 5, 'min="0" max="100"')}</div>`}
    <div class="btns">
      <button class="ghost" data-pa="front">${icon('front', 15)} Front</button>
      <button class="ghost" data-pa="back">${icon('back', 15)} Back</button>
      <button class="ghost" data-pa="dup">${icon('copy', 15)} Duplicate</button>
      <button class="ghost danger" data-pa="delete">${icon('trash', 15)} Delete</button>
    </div>`;
}

const TITLES = { text: 'Text', image: 'Image', signature: 'Signature', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', pen: 'Drawing', highlight: 'Highlight', underline: 'Underline', strike: 'Strikethrough', whiteout: 'Whiteout', redact: 'Redaction', note: 'Sticky note', link: 'Link', field: 'Form field' };
const FIELD_TITLES = { text: 'Text field', checkbox: 'Checkbox', radio: 'Radio button', dropdown: 'Dropdown', list: 'List box', submit: 'Submit button', reset: 'Reset button' };

function objectPanel(o) {
  let h = `<h3>${o.type === 'field' ? FIELD_TITLES[o.ftype] : TITLES[o.type]}</h3>`;
  switch (o.type) {
    case 'text':
      if (o.tpl) h += `<div class="note">Generated by Page numbers: “${esc(o.tpl)}”. Style it here; change the wording from Document → Page numbers.</div>`;
      else if (o.orig) h += `<div class="note">Editing the PDF's original text. On download the old words are removed from the file and yours are written in the document's own font, or the closest match. This step runs on the LumaPDF server; the file is not stored. Leave it empty to delete the line.</div>`;
      h += textControls(o) + `<h4>Background</h4><div class="row">${color('bg', o.bg || '#fff3b0')}${chk('nobg', 'None', !o.bg)}</div>`;
      break;
    case 'image': case 'signature':
      h += `<div class="btns"><button class="ghost" data-pa="replace">${icon('image', 15)} Replace</button><button class="ghost" data-pa="aspect">Original ratio</button></div>`;
      break;
    case 'rect': case 'ellipse': case 'line': case 'arrow': case 'pen': h += shapeControls(o); break;
    case 'highlight': h += `<h4>Color</h4>${swatches('color', HL, o.color)}<div class="row" style="margin-top:10px">${color('color', o.color)}</div>`; break;
    case 'underline': case 'strike': h += `<h4>Color</h4>${swatches('color', MARK, o.color)}<div class="row" style="margin-top:10px">${color('color', o.color)}</div>`; break;
    case 'whiteout': h += `<div class="note warn">Whiteout only covers content. The text underneath can still be copied from the PDF. Use Redact to remove it for good.</div><div class="row">${color('color', o.color || '#ffffff')}<span class="muted">Cover color</span></div>`; break;
    case 'redact': h += `<div class="note warn">On download, this page is rebuilt as an image with this area blacked out, so the hidden content is permanently removed. Text on the page will no longer be selectable.</div>`; break;
    case 'note':
      h += `<label class="f">Comment<textarea data-k="text" id="noteText" placeholder="Write a comment">${esc(o.text)}</textarea></label>
        <div class="row">${txt('author', 'Author', o.author || '', 'LumaPDF')}</div><h4>Color</h4>${swatches('color', NOTE, o.color)}
        <div class="note">Saved as a real PDF comment: readers such as Acrobat and Preview show it as a sticky note.</div>`;
      break;
    case 'link': {
      const pages = S.doc.pages.length;
      h += `<div class="row">${txt('url', 'Web address', o.url, 'https://example.com', 'url')}</div>
        <div class="row">${num('dest', `Or go to page (1–${pages})`, o.dest || '', 1, `min="1" max="${pages}"`)}</div>
        ${!o.url && !o.dest ? '<div class="note warn">Set a web address or a page, or the link is skipped when saving.</div>' : ''}`;
      break;
    }
    case 'field': h += fieldControls(o); break;
  }
  return h + common(o);
}

function fieldControls(o) {
  let h = `<div class="row"><label class="f">Field name<input type="text" data-k="name" data-t="name" value="${esc(o.name)}" spellcheck="false"></label></div>`;
  if (o.ftype === 'text') h += `<div class="row">${txt('value', 'Default value', o.value)}</div>${chk('multiline', 'Multiple lines', o.multiline)}`;
  if (o.ftype === 'checkbox') h += chk('value', 'Checked by default', o.value);
  if (o.ftype === 'radio') h += `<div class="row">${txt('group', 'Group name', o.group)}</div><div class="row">${txt('option', 'Value when chosen', o.option)}</div>${chk('radioValue', 'Selected by default', o.value)}<div class="note">Buttons with the same group name act as one question: choosing one clears the others.</div>`;
  if (o.ftype === 'dropdown' || o.ftype === 'list') h += `<label class="f">Options, one per line<textarea data-k="options" data-t="lines">${esc((o.options || []).join('\n'))}</textarea></label>${sel('value', 'Default', o.value, [['', '(none)'], ...(o.options || []).map(x => [x, x])])}`;
  if (o.ftype === 'submit') h += `<div class="row">${txt('label', 'Label', o.label)}</div><div class="row">${txt('url', 'Send form data to', o.url, 'https://example.com/form', 'url')}</div>`;
  if (o.ftype === 'reset') h += `<div class="row">${txt('label', 'Label', o.label)}</div>`;
  if (!['submit', 'reset'].includes(o.ftype)) h += `<div class="row" style="margin-top:6px">${chk('required', 'Required', o.required)}${chk('readOnly', 'Read only', o.readOnly)}</div>`;
  h += `<h4>Appearance</h4><div class="row">${num('fontSize', 'Font size', o.fontSize || 11, 0.5)}</div>
    <div class="row"><label class="f">Text${color('textColor', o.textColor || '#111111')}</label><label class="f">Fill${color('bg', o.bg || '#ffffff')}</label><label class="f">Border${color('border', o.border || '#5b7cfa')}</label></div>`;
  return h;
}

function multiPanel(list) {
  return `<h3>${list.length} objects</h3>
    <h4>Align</h4>
    <div class="seg" style="margin-bottom:8px">${['L', 'C', 'R'].map((a, i) => `<button data-pa="align${a}" title="Align ${['left', 'center', 'right'][i]}">${icon(['alignL', 'alignC', 'alignR'][i], 16)}</button>`).join('')}</div>
    <div class="seg">${['T', 'M', 'B'].map((a, i) => `<button data-pa="align${a}" title="Align ${['top', 'middle', 'bottom'][i]}">${icon(['alignT', 'alignM', 'alignB'][i], 16)}</button>`).join('')}</div>
    <div class="row" style="margin-top:12px">${num('opacityPct', 'Opacity %', Math.round((list[0].opacity ?? 1) * 100), 5, 'min="0" max="100"')}</div>
    <div class="btns">
      <button class="ghost" data-pa="front">${icon('front', 15)} Front</button><button class="ghost" data-pa="back">${icon('back', 15)} Back</button>
      <button class="ghost" data-pa="dup">${icon('copy', 15)} Duplicate</button><button class="ghost danger" data-pa="delete">${icon('trash', 15)} Delete</button>
    </div>`;
}

const TOOL_TIPS = {
  select: 'Click any text, in the PDF or added by you, to edit it right there. Drag to move or select, use the handles to resize, Shift-click to select several.',
  textsel: 'Drag across the page to select its text, then copy with Ctrl+C.',
  text: 'Click anywhere on a page to start typing.',
  edittext: 'Click any line of the original text and type. When you download, the PDF itself is changed: the old words are replaced in the same font.',
  image: 'Pick an image; it is placed where you clicked.', signature: 'Draw, type or upload your signature, then place it on the page.',
  whiteout: 'Drag over content to cover it.', redact: 'Drag over content that must be removed. It is permanently deleted when you download.',
  highlight: 'Drag over text to highlight it.', underline: 'Drag over text to underline it.', strike: 'Drag over text to strike it out.',
  note: 'Click to drop a sticky note, then type your comment here.', link: 'Drag a box over the area that should be clickable.',
  pen: 'Draw freehand. Release to finish a stroke.', line: 'Drag to draw a line. Hold Shift to snap to 45°.', arrow: 'Drag to draw an arrow. Hold Shift to snap to 45°.',
  rect: 'Drag to draw a rectangle.', ellipse: 'Drag to draw an ellipse.',
  ftext: 'Drag to place a text field.', fcheck: 'Click to place a checkbox.', fradio: 'Click to place a radio button. Buttons in the same group form one question.',
  fdrop: 'Drag to place a dropdown.', flist: 'Drag to place a list box.', fsubmit: 'Place a button that sends the form to a web address.', freset: 'Place a button that clears the form.',
};

function toolPanel() {
  const tool = S.ui.tool, st = S.style, type = TOOL_TYPE[tool];
  let h = `<h3>${tool === 'select' ? 'Document' : 'Tool settings'}</h3><div class="note">${TOOL_TIPS[tool] || ''}</div>`;
  if (type === 'text') h += textControls(st);
  else if (['rect', 'ellipse', 'line', 'arrow', 'pen'].includes(type)) h += shapeControls({ type, stroke: st.stroke, fill: st.fill, strokeWidth: st.strokeWidth, radius: st.radius }, true)
    + `<div class="row">${num('opacityPct', 'Opacity %', Math.round(st.opacity * 100), 5, 'min="0" max="100"')}</div>`;
  else if (type === 'highlight') h += `<h4>Color</h4>${swatches('color', HL, st.hlColor, 'hlColor')}`;
  else if (type === 'underline' || type === 'strike') h += `<h4>Color</h4>${swatches('color', MARK, st.markColor, 'markColor')}`;
  else if (type === 'note') h += `<h4>Color</h4>${swatches('color', NOTE, st.noteColor, 'noteColor')}`;
  else if (type === 'whiteout') h += `<div class="row">${color('whiteColor', st.whiteColor)}<span class="muted">Cover color</span></div>`;
  if (tool === 'select' && S.doc.pages.length) {
    const p = S.doc.pages[S.ui.current] || S.doc.pages[0];
    const inch = v => (v / 72).toFixed(2), mm = v => Math.round(v / 72 * 25.4);
    const R = displayRot(p); const w = R % 180 ? p.h : p.w, hh = R % 180 ? p.w : p.h;
    h += `<div class="kv"><span>Pages</span><span>${S.doc.pages.length}</span><span>Page ${S.ui.current + 1}</span><span>${mm(w)} × ${mm(hh)} mm (${inch(w)} × ${inch(hh)} in)</span><span>Objects</span><span>${S.doc.objects.length}</span>${S.formWidgets.length ? `<span>Form fields</span><span>${new Set(S.formWidgets.map(x => x.name)).size}</span>` : ''}</div>
      <h4>Document properties</h4>
      ${txt('meta.title', 'Title', S.doc.meta.title)}${txt('meta.author', 'Author', S.doc.meta.author)}${txt('meta.subject', 'Subject', S.doc.meta.subject)}${txt('meta.keywords', 'Keywords', S.doc.meta.keywords, 'comma, separated')}`;
  }
  return h;
}

export function render() {
  if (!panel) return;
  if (panel.contains(document.activeElement) && document.activeElement.matches('input[type=text],input[type=number],input[type=url],textarea') && !render.force) return;
  render.force = false;
  const list = selected();
  panel.innerHTML = list.length === 1 ? objectPanel(list[0]) : list.length > 1 ? multiPanel(list) : toolPanel();
  panel.querySelectorAll('.f').forEach(l => { if (l.querySelector('.row')) l.style.flex = '0 0 auto'; });
}
export function forceRender() { render.force = true; render(); }
export function focusNote() { forceRender(); const t = panel.querySelector('#noteText, input[data-k="url"], input[data-k="name"]'); if (t) { t.focus(); t.select?.(); } }
