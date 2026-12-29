// Swoop page helper: lists what can be clicked, performs actions, draws the
// teaching pointer and the "Swoop is working" glow. Runs in every page.
(() => {
  if (window.__swoopLoaded) return;
  window.__swoopLoaded = true;

  const SEL = [
    'a[href]', 'button', 'input:not([type=hidden])', 'textarea', 'select', 'summary',
    '[role=button]', '[role=link]', '[role=tab]', '[role=menuitem]', '[role=menuitemcheckbox]',
    '[role=option]', '[role=checkbox]', '[role=radio]', '[role=switch]', '[role=combobox]',
    '[role=textbox]', '[role=searchbox]', '[contenteditable=""]', '[contenteditable=true]', '[onclick]', '[tabindex="0"]'
  ].join(',');
  const MAX = 220;
  let map = new Map();          // id -> element (from the last listing)
  let nextId = 1;

  // ---------- overlay (shadow DOM so page styles can't touch it) ----------
  let host, root;
  function overlay() {
    if (root) return root;
    host = document.createElement('swoop-overlay');
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      :host{all:initial}
      .glow{position:fixed;inset:0;pointer-events:none;box-shadow:inset 0 0 0 2px rgba(95,246,236,.85),inset 0 0 28px rgba(95,246,236,.35);opacity:0;transition:opacity .3s}
      .glow.on{opacity:1}
      .ring{position:fixed;border:3px solid #5ff6ec;border-radius:14px;box-shadow:0 0 0 4px rgba(95,246,236,.25),0 0 24px rgba(95,246,236,.7);transition:all .25s ease;pointer-events:none}
      .ring.pulse{animation:p 1.4s ease-in-out infinite}
      @keyframes p{0%,100%{box-shadow:0 0 0 4px rgba(95,246,236,.25),0 0 18px rgba(95,246,236,.6)}50%{box-shadow:0 0 0 10px rgba(95,246,236,.08),0 0 34px rgba(95,246,236,.9)}}
      .note{position:fixed;max-width:280px;padding:9px 12px;border-radius:12px;background:rgba(7,11,24,.94);color:#e8f6f7;font:500 14px/1.4 system-ui,sans-serif;border:1px solid rgba(95,246,236,.5);box-shadow:0 10px 30px rgba(0,0,0,.45)}
      .note b{color:#5ff6ec;font-weight:600}
      .tag{position:fixed;font:600 10px/1 system-ui,sans-serif;color:#070b18;background:#5ff6ec;border-radius:4px;padding:2px 3px;opacity:.9}
      .dot{position:fixed;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:#5ff6ec;box-shadow:0 0 16px #5ff6ec;transition:left .35s ease,top .35s ease}
    </style><div class="glow"></div><div class="layer"></div>`;
    (document.documentElement || document.body).appendChild(host);
    return root;
  }
  const layer = () => overlay().querySelector('.layer');

  // follow an element while the page scrolls
  let pointers = [];
  function track() {
    for (const p of pointers) {
      const r = p.el && p.el.isConnected ? p.el.getBoundingClientRect() : p.rect;
      if (!r) continue;
      Object.assign(p.ring.style, { left: (r.left - 6) + 'px', top: (r.top - 6) + 'px', width: (r.width + 12) + 'px', height: (r.height + 12) + 'px' });
      if (p.note) {
        const below = r.bottom + 14 + p.note.offsetHeight < innerHeight;
        p.note.style.left = Math.max(8, Math.min(innerWidth - p.note.offsetWidth - 8, r.left)) + 'px';
        p.note.style.top = (below ? r.bottom + 12 : Math.max(8, r.top - p.note.offsetHeight - 12)) + 'px';
      }
    }
    if (pointers.length) requestAnimationFrame(track);
  }
  function clearPointers() { pointers.forEach(p => { p.ring.remove(); p.note && p.note.remove(); }); pointers = []; }
  function point(el, note, rect) {
    const ring = document.createElement('div'); ring.className = 'ring pulse';
    layer().appendChild(ring);
    let n = null;
    if (note) { n = document.createElement('div'); n.className = 'note'; n.innerHTML = '<b>Swoop</b> · '; n.appendChild(document.createTextNode(note)); layer().appendChild(n); }
    const first = !pointers.length;
    pointers.push({ el, rect, ring, note: n });
    if (first) requestAnimationFrame(track);
  }
  function flash(el) {
    clearTimeout(flash.t);
    clearPointers(); point(el, null);
    flash.t = setTimeout(clearPointers, 900);
  }

  let tags = [];
  function showTags(on) {
    tags.forEach(t => t.remove()); tags = [];
    if (!on) return;
    for (const [id, el] of map) {
      const r = el.getBoundingClientRect();
      const t = document.createElement('div'); t.className = 'tag'; t.textContent = id;
      t.style.left = Math.max(0, r.left - 2) + 'px'; t.style.top = Math.max(0, r.top - 2) + 'px';
      layer().appendChild(t); tags.push(t);
    }
  }

  // ---------- reading the page ----------
  function visible(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (r.bottom < -40 || r.top > innerHeight + 40 || r.right < 0 || r.left > innerWidth) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0) return false;
    return true;
  }
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  function labelOf(el) {
    const by = el.getAttribute('aria-labelledby');
    let t = el.getAttribute('aria-label') || (by && clean(by.split(' ').map(i => document.getElementById(i)?.innerText).join(' ')));
    if (!t && el.labels && el.labels.length) t = el.labels[0].innerText;
    if (!t && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) t = el.placeholder || el.name;
    if (!t) t = el.innerText;
    if (!t) t = el.title || el.querySelector?.('img[alt]')?.alt || el.getAttribute('alt') || el.value;
    return clean(t).slice(0, 80);
  }
  function kindOf(el) {
    const role = el.getAttribute('role');
    if (role) return role;
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') return 'input:' + (el.type || 'text');
    if (tag === 'a') return 'link';
    if (el.isContentEditable) return 'textbox';
    return tag;
  }
  function list() {
    map = new Map(); nextId = 1;
    const out = [];
    const seen = new Set();
    for (const el of document.querySelectorAll(SEL)) {
      if (out.length >= MAX) break;
      if (seen.has(el) || !visible(el)) continue;
      // skip wrappers whose only purpose is a child we already list
      if (el.closest('[aria-hidden=true]')) continue;
      seen.add(el);
      const id = nextId++;
      map.set(id, el);
      const item = { id, kind: kindOf(el), label: labelOf(el) };
      if ('value' in el && el.value && el.type !== 'password' && el.tagName !== 'BUTTON') item.value = clean(el.value).slice(0, 60);
      if (el.type === 'password') item.value = el.value ? '(filled)' : '';
      if (el.checked) item.checked = true;
      if (el.disabled) item.disabled = true;
      if (el.tagName === 'A') item.href = el.getAttribute('href')?.slice(0, 80);
      out.push(item);
    }
    return {
      title: document.title, url: location.href,
      scroll: { y: Math.round(scrollY), max: Math.round(document.documentElement.scrollHeight - innerHeight) },
      elements: out
    };
  }
  function pageText() {
    const main = document.querySelector('main, [role=main], article') || document.body;
    return clean(main.innerText).slice(0, 8000);
  }

  // ---------- acting ----------
  function el(id) {
    const e = map.get(Number(id));
    if (!e || !e.isConnected) throw new Error('Element ' + id + ' is gone. Call get_elements again.');
    return e;
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function click(id) {
    const e = el(id);
    e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    await sleep(60);
    flash(e);
    const r = e.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, view: window };
    e.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerType: 'mouse', isPrimary: true }));
    e.dispatchEvent(new MouseEvent('mousedown', o));
    e.focus?.({ preventScroll: true });
    e.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'mouse', isPrimary: true }));
    e.dispatchEvent(new MouseEvent('mouseup', o));
    e.click();
    return { ok: true, clicked: labelOf(e) || kindOf(e) };
  }
  function setNative(e, v) {
    const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    setter ? setter.call(e, v) : (e.value = v);
  }
  async function type(id, text, clear = true, enter = false) {
    const e = el(id);
    e.scrollIntoView({ block: 'center', behavior: 'instant' });
    flash(e);
    e.focus();
    if (e.tagName === 'SELECT') return choose(id, text);
    if (e.isContentEditable) {
      if (clear) { document.getSelection().selectAllChildren(e); document.execCommand('delete'); }
      document.execCommand('insertText', false, text);
    } else {
      setNative(e, (clear ? '' : e.value) + text);
      e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (enter) {
      const k = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
      const go = e.dispatchEvent(new KeyboardEvent('keydown', k));
      e.dispatchEvent(new KeyboardEvent('keypress', k));
      e.dispatchEvent(new KeyboardEvent('keyup', k));
      if (go && e.form && e.tagName === 'INPUT') { await sleep(80); if (e.isConnected) e.form.requestSubmit?.(); }
    }
    return { ok: true, typed: text.length + ' characters into ' + (labelOf(e) || kindOf(e)) };
  }
  function choose(id, option) {
    const e = el(id);
    if (e.tagName !== 'SELECT') throw new Error('Element ' + id + ' is not a dropdown; click it and pick the option instead.');
    const want = clean(option).toLowerCase();
    const opt = [...e.options].find(o => clean(o.text).toLowerCase() === want) || [...e.options].find(o => clean(o.text).toLowerCase().includes(want));
    if (!opt) return { ok: false, error: 'No option like "' + option + '". Options: ' + [...e.options].map(o => clean(o.text)).slice(0, 30).join(' | ') };
    e.value = opt.value;
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    flash(e);
    return { ok: true, selected: clean(opt.text) };
  }
  function scroll(direction, amount) {
    const h = innerHeight * (amount === 'small' ? 0.35 : amount === 'page' ? 0.9 : 0.6);
    const d = { down: [0, h], up: [0, -h], right: [h, 0], left: [-h, 0] }[direction] || [0, h];
    if (direction === 'top') scrollTo({ top: 0 }); else if (direction === 'bottom') scrollTo({ top: document.documentElement.scrollHeight });
    else scrollBy({ left: d[0], top: d[1], behavior: 'instant' });
    return { ok: true, y: Math.round(scrollY), max: Math.round(document.documentElement.scrollHeight - innerHeight) };
  }
  function key(name) {
    const t = document.activeElement || document.body;
    const k = { key: name, code: name, bubbles: true, cancelable: true };
    t.dispatchEvent(new KeyboardEvent('keydown', k)); t.dispatchEvent(new KeyboardEvent('keyup', k));
    return { ok: true };
  }

  // Esc twice quickly = stop Swoop
  let lastEsc = 0;
  addEventListener('keydown', ev => {
    if (ev.key !== 'Escape' || !ev.isTrusted) return;
    const now = Date.now();
    if (now - lastEsc < 700) chrome.runtime.sendMessage({ from: 'page', type: 'stop' }).catch(() => {});
    lastEsc = now;
  }, true);
  // real mouse movement by the user = they want control back (Skydive does the same)
  let lastMove = 0, sessionOn = false;
  addEventListener('mousemove', ev => {
    if (!ev.isTrusted || !sessionOn) return;
    const now = Date.now();
    if (now - lastMove > 1500) chrome.runtime.sendMessage({ from: 'page', type: 'userMoved' }).catch(() => {});
    lastMove = now;
  }, { passive: true });

  chrome.runtime.onMessage.addListener((m, _s, reply) => {
    (async () => {
      switch (m.cmd) {
        case 'ping': return { ok: true };
        case 'list': { const r = list(); if (m.tags) showTags(true); return { ok: true, ...r }; }
        case 'text': return { ok: true, title: document.title, url: location.href, text: pageText() };
        case 'click': return await click(m.id);
        case 'type': return await type(m.id, String(m.text ?? ''), m.clear !== false, !!m.enter);
        case 'select': return choose(m.id, String(m.option ?? ''));
        case 'scroll': return scroll(m.direction, m.amount);
        case 'key': return key(m.key);
        case 'point': {
          if (!m.keep) clearPointers();
          point(el(m.id), m.note || null);
          el(m.id).scrollIntoView({ block: 'center', behavior: 'smooth' });
          return { ok: true };
        }
        case 'clear': clearPointers(); showTags(false); return { ok: true };
        case 'tags': showTags(!!m.on); return { ok: true };
        case 'describe': { const e = el(m.id); return { ok: true, label: labelOf(e), kind: kindOf(e), inForm: !!e.closest('form') }; }
        case 'session': sessionOn = !!m.on; overlay().querySelector('.glow').classList.toggle('on', !!m.on); if (!m.on) { clearPointers(); showTags(false); } return { ok: true };
        default: return { ok: false, error: 'Unknown command ' + m.cmd };
      }
    })().then(reply, err => reply({ ok: false, error: String(err && err.message || err) }));
    return true;
  });
})();
