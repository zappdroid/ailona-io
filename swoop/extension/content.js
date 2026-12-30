// Swoop page helper: lists what can be clicked, performs actions with a visible
// Swoop cursor, draws teaching pointers, closes popups, records "Show me once"
// demonstrations and draws the "Swoop is working" glow. Runs in every page.
(() => {
  if (window.__swoopLoaded) return;
  window.__swoopLoaded = true;

  const SEL = [
    'a[href]', 'button', 'input:not([type=hidden])', 'textarea', 'select', 'summary', 'label[for]',
    '[role=button]', '[role=link]', '[role=tab]', '[role=menuitem]', '[role=menuitemcheckbox]', '[role=menuitemradio]',
    '[role=option]', '[role=checkbox]', '[role=radio]', '[role=switch]', '[role=combobox]',
    '[role=textbox]', '[role=searchbox]', '[contenteditable=""]', '[contenteditable=true]', '[onclick]', '[tabindex="0"]'
  ].join(',');
  const MAX = 220;
  const THEMES = { aqua: '95,246,236', coral: '255,138,104', violet: '176,140,255', lime: '170,240,90', gold: '255,209,102' };
  const SPEED = { deliberate: 750, balanced: 380, fast: 120 };
  let rgb = THEMES.aqua, speed = 'balanced';
  let map = new Map();
  let sessionOn = false, recording = false;

  // ---------- overlay (shadow DOM so page styles can't touch it) ----------
  let host, root;
  function overlay() {
    if (root && host.isConnected) return root;
    host = document.createElement('swoop-overlay');
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      :host{all:initial}
      .glow{position:fixed;inset:0;pointer-events:none;box-shadow:inset 0 0 0 2px rgba(var(--c),.85),inset 0 0 28px rgba(var(--c),.35);opacity:0;transition:opacity .3s}
      .glow.on{opacity:1}
      .glow.rec{box-shadow:inset 0 0 0 3px rgba(255,80,80,.9),inset 0 0 30px rgba(255,80,80,.35);opacity:1}
      .ring{position:fixed;border:3px solid rgb(var(--c));border-radius:14px;box-shadow:0 0 0 4px rgba(var(--c),.25),0 0 24px rgba(var(--c),.7);pointer-events:none}
      .ring.pulse{animation:p 1.4s ease-in-out infinite}
      @keyframes p{0%,100%{box-shadow:0 0 0 4px rgba(var(--c),.25),0 0 18px rgba(var(--c),.6)}50%{box-shadow:0 0 0 10px rgba(var(--c),.08),0 0 34px rgba(var(--c),.9)}}
      .note{position:fixed;max-width:280px;padding:9px 12px;border-radius:12px;background:rgba(7,11,24,.94);color:#e8f6f7;font:500 14px/1.4 system-ui,sans-serif;border:1px solid rgba(var(--c),.5);box-shadow:0 10px 30px rgba(0,0,0,.45)}
      .note b{color:rgb(var(--c));font-weight:600}
      .tag{position:fixed;font:600 10px/1 system-ui,sans-serif;color:#070b18;background:rgb(var(--c));border-radius:4px;padding:2px 3px;opacity:.9}
      .cur{position:fixed;left:0;top:0;width:26px;height:30px;opacity:0;transition:opacity .25s;filter:drop-shadow(0 0 6px rgba(var(--c),.9)) drop-shadow(0 2px 3px rgba(0,0,0,.5));will-change:transform}
      .cur.on{opacity:1}
      .cur path{fill:rgb(var(--c))}
      .cur .lbl{position:absolute;left:20px;top:22px;font:600 10px/1 system-ui,sans-serif;letter-spacing:.12em;color:#070b18;background:rgb(var(--c));border-radius:6px;padding:3px 5px}
      .rip{position:fixed;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;border:2px solid rgb(var(--c));animation:r .5s ease-out forwards}
      @keyframes r{to{transform:scale(4);opacity:0}}
    </style><div class="glow"></div><div class="layer"></div>
    <div class="cur"><svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2 L3 24 L9 18.5 L13 27 L17 25 L13 16.5 L21 16.5 Z" stroke="#070b18" stroke-width="1.6" stroke-linejoin="round"/></svg><span class="lbl">SWOOP</span></div>`;
    host.style.setProperty('--c', rgb);
    (document.documentElement || document.body).appendChild(host);
    return root;
  }
  const layer = () => overlay().querySelector('.layer');
  function setTheme(name) { rgb = THEMES[name] || THEMES.aqua; overlay(); host.style.setProperty('--c', rgb); }

  // ---------- Swoop cursor ----------
  let cx = innerWidth * 0.5, cy = innerHeight * 0.4, curHide;
  function moveCursor(x, y) {
    const cur = overlay().querySelector('.cur');
    const ms = SPEED[speed] || 380;
    cur.classList.add('on');
    clearTimeout(curHide); curHide = setTimeout(() => cur.classList.remove('on'), 5000);
    const fx = cx, fy = cy, t0 = performance.now();
    cx = x; cy = y;
    return new Promise(res => {
      let done = false;
      const finish = () => { if (!done) { done = true; cur.style.transform = `translate(${x - 3}px,${y - 2}px)`; res(); } };
      if (document.hidden) return finish();
      const step = now => {
        if (done) return;
        const k = Math.min(1, (now - t0) / ms), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        // a gentle arc, like a hand moving a mouse
        const ax = fx + (x - fx) * e, ay = fy + (y - fy) * e - Math.sin(e * Math.PI) * Math.min(60, Math.hypot(x - fx, y - fy) * .12);
        cur.style.transform = `translate(${ax - 3}px,${ay - 2}px)`;
        k < 1 ? requestAnimationFrame(step) : finish();
      };
      requestAnimationFrame(step);
      setTimeout(finish, ms + 150); // windows that don't paint don't animate; never hang
    });
  }
  function ripple(x, y) { const r = document.createElement('div'); r.className = 'rip'; r.style.left = x + 'px'; r.style.top = y + 'px'; layer().appendChild(r); setTimeout(() => r.remove(), 600); }

  // ---------- pointers (teaching) ----------
  let pointers = [];
  function track() {
    for (const p of pointers) {
      const r = p.el && p.el.isConnected ? p.el.getBoundingClientRect() : null;
      if (!r) continue;
      Object.assign(p.ring.style, { left: (r.left - 6) + 'px', top: (r.top - 6) + 'px', width: (r.width + 12) + 'px', height: (r.height + 12) + 'px' });
      if (p.note) {
        const below = r.bottom + 34 + p.note.offsetHeight < innerHeight;
        p.note.style.left = Math.max(8, Math.min(innerWidth - p.note.offsetWidth - 8, r.left + Math.min(r.width / 2, 40) + 14)) + 'px';
        p.note.style.top = (below ? r.bottom + 30 : Math.max(8, r.top - p.note.offsetHeight - 12)) + 'px';
      }
    }
  }
  function loop() { track(); if (pointers.length) requestAnimationFrame(loop); }
  function clearPointers() { pointers.forEach(p => { p.ring.remove(); p.note && p.note.remove(); }); pointers = []; }
  function point(el, note) {
    const ring = document.createElement('div'); ring.className = 'ring pulse';
    layer().appendChild(ring);
    let n = null;
    if (note) { n = document.createElement('div'); n.className = 'note'; n.innerHTML = '<b>Swoop</b> · '; n.appendChild(document.createTextNode(note)); layer().appendChild(n); }
    const first = !pointers.length;
    pointers.push({ el, ring, note: n });
    track();
    if (first) requestAnimationFrame(loop);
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
    return !(s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0);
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
  const POPUP_HINT = /cookie|consent|gdpr|privacy-banner|modal|popup|pop-up|overlay|newsletter|subscribe|dialog|interstitial|onetrust|didomi|cmp/i;
  const classOf = p => String(p.className?.baseVal ?? p.className ?? '');
  function popupOf(el) {
    const d = el.closest('[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open]');
    if (d) return d;
    for (let p = el; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (s.position === 'fixed' || s.position === 'sticky') {
        const r = p.getBoundingClientRect();
        if (POPUP_HINT.test((p.id || '') + ' ' + classOf(p)) || ((+s.zIndex || 0) >= 10 && r.width * r.height > innerWidth * innerHeight * 0.2)) return p;
      }
    }
    return null;
  }
  function list() {
    map = new Map();
    let nextId = 1;
    const out = [], seen = new Set();
    for (const el of document.querySelectorAll(SEL)) {
      if (out.length >= MAX) break;
      if (seen.has(el) || !visible(el) || el.closest('[aria-hidden=true]')) continue;
      if (el.tagName === 'LABEL' && el.control && visible(el.control)) continue; // the field itself is listed
      seen.add(el);
      const id = nextId++;
      map.set(id, el);
      const item = { id, kind: kindOf(el), label: labelOf(el) };
      if ('value' in el && el.value && el.type !== 'password' && el.tagName !== 'BUTTON') item.value = clean(el.value).slice(0, 60);
      if (el.type === 'password') item.value = el.value ? '(filled)' : '';
      if (el.checked) item.checked = true;
      if (el.disabled) item.disabled = true;
      if (el.tagName === 'A') item.href = el.getAttribute('href')?.slice(0, 80);
      if (popupOf(el)) item.popup = true;
      out.push(item);
    }
    return { title: document.title, url: location.href, scroll: { y: Math.round(scrollY), max: Math.round(document.documentElement.scrollHeight - innerHeight) }, elements: out };
  }
  function pageText() {
    const main = document.querySelector('main, [role=main], article') || document.body;
    return clean(main.innerText).slice(0, 8000);
  }

  // ---------- waiting for the page to calm down ----------
  function settle(max = 4000, quiet = 400) {
    return new Promise(res => {
      let t, done = false;
      const finish = () => { if (done) return; done = true; obs.disconnect(); clearTimeout(t); clearTimeout(cap); res({ ok: true }); };
      const obs = new MutationObserver(() => { clearTimeout(t); t = setTimeout(finish, quiet); });
      obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
      t = setTimeout(finish, quiet);
      const cap = setTimeout(finish, max);
    });
  }

  // ---------- acting ----------
  function el(id) {
    const e = map.get(Number(id));
    if (!e || !e.isConnected) throw new Error('Element ' + id + ' is gone. Call get_elements again.');
    return e;
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function aim(e) {
    e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    await sleep(40);
    const r = e.getBoundingClientRect();
    const x = r.left + Math.min(r.width / 2, 40 + r.width * 0.2), y = r.top + r.height / 2;
    await moveCursor(x, y);
    return { x, y };
  }
  async function click(id) {
    const e = el(id);
    const { x, y } = await aim(e);
    ripple(x, y);
    const o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, view: window };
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
    if (e.tagName === 'SELECT') return choose(id, text);
    if (e.type === 'password') return { ok: false, error: 'Never type passwords. Ask the user to type it themselves.' };
    const { x, y } = await aim(e); ripple(x, y);
    e.focus();
    if (e.isContentEditable) {
      if (clear) { document.getSelection().selectAllChildren(e); document.execCommand('delete'); }
      document.execCommand('insertText', false, text);
    } else {
      // Deliberate speed types in visible chunks; the others in one go
      const base = clear ? '' : e.value;
      const chunks = speed === 'deliberate' && text.length < 200 ? Math.max(1, Math.min(12, Math.ceil(text.length / 4))) : 1;
      for (let i = 1; i <= chunks; i++) {
        const part = text.slice(0, Math.round(text.length * i / chunks));
        setNative(e, base + part);
        e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: part.slice(-1) }));
        if (chunks > 1) await sleep(45);
      }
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

  // Close cookie banners and popups: prefer reject / necessary-only / close; never accept on the user's behalf.
  const PREF = [
    /^(reject( all)?|decline( all)?|deny|refuse|only necessary|necessary only|use necessary cookies only|essential only|rechazar( todo)?|solo necesarias)$/i,
    /^(close|×|✕|x|no,? thanks|no thank you|not now|maybe later|later|dismiss|skip|cerrar|ahora no)$/i,
    /^(got it|ok|okay|continue|understood|entendido)$/i
  ];
  async function dismiss() {
    list();
    const cands = [];
    for (const [id, e] of map) {
      if (!popupOf(e)) continue;
      const lab = labelOf(e);
      let r = PREF.findIndex(re => re.test(lab));
      if (r < 0 && /close|dismiss|cerrar/i.test((e.getAttribute('aria-label') || '') + ' ' + classOf(e))) r = 1;
      if (r >= 0) cands.push({ id, r, lab: lab || 'close' });
    }
    if (!cands.length) {
      const accept = [...map].filter(([, e]) => popupOf(e) && /accept|agree|allow all|aceptar/i.test(labelOf(e))).map(([id, e]) => id + ' "' + labelOf(e) + '"');
      return { ok: false, error: accept.length ? 'Only accept-type buttons found: ' + accept.join(', ') + '. Ask the user before accepting.' : 'No popup or banner found.' };
    }
    cands.sort((a, b) => a.r - b.r);
    await click(cands[0].id);
    await settle(1500, 250);
    return { ok: true, closed: cands[0].lab };
  }

  // ---------- user takes control / exit / recording ----------
  let lastEsc = 0, lastUser = 0;
  const send = m => { try { chrome.runtime.sendMessage(m).catch(() => {}); } catch {} };
  function userActive() { const now = Date.now(); if (now - lastUser > 800) send({ from: 'page', type: 'userActive' }); lastUser = now; }
  addEventListener('keydown', ev => {
    if (!ev.isTrusted) return;
    if (ev.key === 'Escape') {
      const now = Date.now();
      if (sessionOn && now - lastEsc < 1000) send({ from: 'page', type: 'exit' });
      lastEsc = now;
      return;
    }
    if (sessionOn) userActive();
  }, true);
  addEventListener('mousemove', ev => { if (ev.isTrusted && sessionOn) userActive(); }, { passive: true, capture: true });

  function recordTarget(ev) {
    const t = ev.target instanceof Element ? ev.target.closest(SEL) || ev.target : null;
    return t && !t.closest('swoop-overlay') ? t : null;
  }
  addEventListener('click', ev => {
    if (!recording || !ev.isTrusted) return;
    const t = recordTarget(ev); if (!t) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !/^(checkbox|radio|submit|button)$/.test(t.type)) return;
    send({ from: 'page', type: 'rec', step: { kind: 'click', label: labelOf(t) || kindOf(t), what: kindOf(t) } });
  }, true);
  addEventListener('change', ev => {
    if (!recording || !ev.isTrusted) return;
    const t = ev.target; if (!(t instanceof Element)) return;
    if (t.tagName === 'SELECT') return send({ from: 'page', type: 'rec', step: { kind: 'select', label: labelOf(t), value: clean(t.options[t.selectedIndex]?.text) } });
    if (/^(checkbox|radio)$/.test(t.type)) return;
    if (/^(INPUT|TEXTAREA)$/.test(t.tagName)) send({ from: 'page', type: 'rec', step: { kind: 'type', label: labelOf(t), value: t.type === 'password' ? null : clean(t.value).slice(0, 300), secret: t.type === 'password' } });
  }, true);
  addEventListener('blur', ev => {
    const t = ev.target;
    if (recording && ev.isTrusted && t instanceof Element && t.isContentEditable) send({ from: 'page', type: 'rec', step: { kind: 'type', label: labelOf(t), value: clean(t.innerText).slice(0, 300) } });
  }, true);

  chrome.runtime.onMessage.addListener((m, _s, reply) => {
    (async () => {
      if (m.speed) speed = m.speed;
      switch (m.cmd) {
        case 'ping': return { ok: true };
        case 'list': { const r = list(); showTags(!!m.tags); return { ok: true, ...r }; }
        case 'text': return { ok: true, title: document.title, url: location.href, text: pageText() };
        case 'click': return await click(m.id);
        case 'type': return await type(m.id, String(m.text ?? ''), m.clear !== false, !!m.enter);
        case 'select': { await aim(el(m.id)); return choose(m.id, String(m.option ?? '')); }
        case 'scroll': return scroll(m.direction, m.amount);
        case 'key': return key(m.key);
        case 'settle': return await settle(m.max || 4000);
        case 'dismiss': return await dismiss();
        case 'point': {
          if (!m.keep) clearPointers();
          const e = el(m.id);
          e.scrollIntoView({ block: 'center', behavior: 'smooth' });
          await sleep(300);
          point(e, m.note || null);
          const r = e.getBoundingClientRect(); moveCursor(r.left + Math.min(r.width / 2, 40), r.top + r.height / 2);
          return { ok: true };
        }
        case 'clear': clearPointers(); showTags(false); return { ok: true };
        case 'describe': { const e = el(m.id); return { ok: true, label: labelOf(e), kind: kindOf(e), inForm: !!e.closest('form'), password: e.type === 'password' }; }
        case 'session': {
          sessionOn = !!m.on; if (m.theme) setTheme(m.theme);
          overlay().querySelector('.glow').classList.toggle('on', sessionOn);
          if (!sessionOn) { clearPointers(); showTags(false); overlay().querySelector('.cur').classList.remove('on'); }
          return { ok: true };
        }
        case 'record': recording = !!m.on; overlay().querySelector('.glow').classList.toggle('rec', recording); return { ok: true };
        default: return { ok: false, error: 'Unknown command ' + m.cmd };
      }
    })().then(reply, err => reply({ ok: false, error: String(err && err.message || err) }));
    return true;
  });
})();
