// Signature requests, sender side: sign in, people, boxes, send, follow up. The server part is services/motion-api/sign.py.
import { openPdfProxy } from './load.js?v=202612302126';
import { modal, confirmBox } from './dialogs.js?v=202612302126';
import { icon } from './icons.js?v=202612302126';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const COLORS = ['#0f9f98', '#d9582f', '#5a55d6', '#b0338a', '#2f7d32', '#a56a00'];
const IDS = { eid: 'Emirates ID', passport: 'Passport' };
const day = t => new Date(t * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function api(path, { body, method, headers } = {}) {
  let r;
  try { r = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: { ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body && !(body instanceof FormData) ? JSON.stringify(body) : body }); }
  catch { throw new Error('No connection. Check your internet and try again.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'The server could not be reached. Try again in a minute.'), { code: r.status });
  return d;
}

// ---------- sign in ----------
async function signedIn() {
  try { return (await api('/api/motion/auth/me')).email; } catch (e) { if (e.code !== 401) throw e; }
  let email = '', ask = '';
  const go = await modal(`<h2>Sign in to send documents</h2><p class="lead">Sending for signature is private for now. We'll email you a 6-digit code.</p>
    <label class="f">Your email<input type="email" id="esMail" autocomplete="email" autofocus></label><div class="err" id="esErr"></div>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok">Email me a code</button></div>`, {
    async onSubmit(m) { email = m.querySelector('#esMail').value.trim(); try { ask = (await api('/api/motion/auth/start', { body: { email, app: 'pdf' } })).ask; return true; } catch (e) { m.querySelector('#esErr').textContent = e.message; return false; } },
  });
  if (!go) return null;
  return modal(`<h2>Type the code</h2><p class="lead">If ${esc(email)} has access, a code is on its way. It works for 10 minutes.</p>
    <label class="f">6-digit code<input type="text" id="esCode" inputmode="numeric" autocomplete="one-time-code" maxlength="7" autofocus></label><div class="err" id="esErr"></div>
    <div class="actions"><button class="ghost" data-res="cancel">Cancel</button><button class="primary" data-res="ok">Sign in</button></div>`, {
    async onSubmit(m) { try { return (await api('/api/motion/auth/verify', { body: { ask, code: m.querySelector('#esCode').value } })).email; } catch (e) { m.querySelector('#esErr').textContent = e.message; return false; } },
  });
}

// ---------- shared: draw a PDF as a column of pages ----------
export async function drawPages(host, pdf, onPage) {
  host.innerHTML = '';
  const io = new IntersectionObserver(es => es.forEach(async e => {
    if (!e.isIntersecting || e.target.dataset.done) return;
    const el = e.target; el.dataset.done = 1;
    const p = await pdf.getPage(+el.dataset.p + 1), v1 = p.getViewport({ scale: 1 });
    const v = p.getViewport({ scale: Math.min(2400, el.clientWidth * Math.min(2.5, devicePixelRatio || 1)) / v1.width });
    const c = el.querySelector('canvas'); c.width = v.width; c.height = v.height;
    await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
  }), { rootMargin: '600px' });
  for (let i = 0; i < pdf.numPages; i++) {
    const v = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
    const el = document.createElement('div'); el.className = 'es-page'; el.dataset.p = i; el.style.aspectRatio = `${v.width} / ${v.height}`;
    el.innerHTML = '<canvas></canvas>'; el._w = v.width; el._h = v.height; host.append(el); onPage?.(el, i); io.observe(el);
  }
  return io;
}

// ---------- the overlay ----------
function overlay(title) {
  document.getElementById('esign')?.remove();
  const o = document.createElement('section'); o.id = 'esign'; o.setAttribute('aria-label', title);
  o.innerHTML = `<header><b>${esc(title)}</b><button class="ib" id="esClose" title="Close" aria-label="Close">${icon('close')}</button></header><div class="es-body"></div>`;
  document.body.append(o);
  return o;
}

export async function openSend(bytes, name, toast) {
  let me; try { me = await signedIn(); } catch (e) { return toast(e.message, 6000); }
  if (!me) return;
  if (bytes.length > 25 * 1024 * 1024) return toast('That PDF is over 25 MB. Compress it first, then send it.', 6000);
  const { pdf } = await openPdfProxy(bytes, false);
  const o = overlay('Request signatures'), body = o.querySelector('.es-body');
  let sender = ''; try { sender = localStorage.getItem('lumapdf-sender') || ''; } catch {}
  const D = { title: name.replace(/\.pdf$/i, ''), sender, note: '', days: 14, people: [person()], cur: 0 };
  let io;
  function person() { return { name: '', email: '', id_type: 'eid', code: '', fields: [] }; }
  const close = () => { io?.disconnect(); o.remove(); pdf.destroy(); };
  o.querySelector('#esClose').onclick = async () => { if (!D.people.some(p => p.name || p.fields.length) || await confirmBox('Stop this request?', 'Nothing has been sent. The people and boxes you added will be lost.', 'Stop')) close(); };

  function stepPeople(msg = '') {
    body.innerHTML = `<form class="es-form" novalidate><p class="es-step">Step 1 of 2</p><h2>Who needs to sign?</h2>
      <div class="es-two"><label>Document title<input id="dTitle" maxlength="120" value="${esc(D.title)}"></label><label>Your name, as they'll see it<input id="dSender" maxlength="80" value="${esc(D.sender)}" autocomplete="name"></label></div>
      <div id="ppl"></div><button type="button" class="ghost" id="addP">${icon('plus', 16)} Add another person</button>
      <label>Message in the email (optional)<textarea id="dNote" maxlength="500">${esc(D.note)}</textarea></label>
      <label>The link works for<select id="dDays">${[3, 7, 14, 30].map(n => `<option value="${n}" ${n === D.days ? 'selected' : ''}>${n} days</option>`).join('')}</select></label>
      <p class="es-note">Each person gets a private link by email. It opens only with the last 4 digits you type here, so take them from their real ID. Don't send them the digits yourself.</p>
      <p class="es-err" role="alert">${esc(msg)}</p><div class="es-foot"><button class="primary">Next: mark where to sign</button></div></form>`;
    const f = body.querySelector('form'), list = f.querySelector('#ppl');
    const read = () => {
      D.title = f.querySelector('#dTitle').value.trim(); D.sender = f.querySelector('#dSender').value.trim(); D.note = f.querySelector('#dNote').value; D.days = +f.querySelector('#dDays').value;
      list.querySelectorAll('fieldset').forEach((x, i) => ['name', 'email', 'id_type', 'code'].forEach(k => { D.people[i][k] = x.querySelector(`[data-k=${k}]`).value.trim(); }));
    };
    const draw = () => {
      list.innerHTML = D.people.map((p, i) => `<fieldset style="--c:${COLORS[i]}"><legend>Person ${i + 1}</legend>${D.people.length > 1 ? `<button type="button" class="ib rm" data-rm="${i}" title="Remove" aria-label="Remove person ${i + 1}">${icon('trash', 16)}</button>` : ''}
        <div class="es-two"><label>Full name<input data-k="name" maxlength="80" value="${esc(p.name)}" autocomplete="off"></label><label>Email<input data-k="email" type="email" value="${esc(p.email)}" autocomplete="off"></label>
        <label>ID they'll use<select data-k="id_type"><option value="eid">Emirates ID</option><option value="passport" ${p.id_type === 'passport' ? 'selected' : ''}>Passport (not a UAE resident)</option></select></label>
        <label><span data-lab>${p.id_type === 'eid' ? 'Last 4 digits of the Emirates ID number' : 'Last 4 characters of the passport number'}</span><input data-k="code" maxlength="5" value="${esc(p.code)}" autocomplete="off" inputmode="${p.id_type === 'eid' ? 'numeric' : 'text'}"></label></div></fieldset>`).join('');
      f.querySelector('#addP').hidden = D.people.length >= 6;
    };
    draw();
    list.onchange = e => { if (e.target.dataset.k === 'id_type') { read(); draw(); } };
    list.onclick = e => { const b = e.target.closest('[data-rm]'); if (b) { read(); D.people.splice(+b.dataset.rm, 1); D.cur = 0; draw(); } };
    f.querySelector('#addP').onclick = () => { read(); D.people.push(person()); draw(); };
    f.onsubmit = e => {
      e.preventDefault(); read();
      const bad = !D.title ? 'Add a document title.' : !D.sender ? 'Add your name.' : D.people.map((p, i) => {
        const code = p.code.replace(/[^a-z0-9]/gi, '');
        return !p.name ? `Add a name for person ${i + 1}.` : !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(p.email) ? `Check ${p.name}'s email address.` : !(p.id_type === 'eid' ? /^\d{4}$/ : /^[a-z0-9]{4}$/i).test(code) ? `Type exactly 4 ${p.id_type === 'eid' ? 'digits' : 'characters'} for ${p.name}.` : '';
      }).find(Boolean) || (new Set(D.people.map(p => p.email.toLowerCase())).size < D.people.length ? 'Each person needs their own email address.' : '');
      if (bad) { f.querySelector('.es-err').textContent = bad; return; }
      try { localStorage.setItem('lumapdf-sender', D.sender); } catch {}
      stepBoxes();
    };
  }

  async function stepBoxes() {
    body.innerHTML = `<div class="es-place"><div class="es-bar"><p class="es-step">Step 2 of 2</p><h2>Tap the page where each person signs</h2><div class="es-chips" role="group" aria-label="Person"></div></div>
      <div class="es-pages"></div><div class="es-foot"><button class="ghost" id="back">Back</button><p class="es-err" role="alert"></p><button class="primary" id="send">Send for signature</button></div></div>`;
    const chips = body.querySelector('.es-chips'), pages = body.querySelector('.es-pages'), fail = t => { body.querySelector('.es-err').textContent = t; };
    const drawChips = () => { chips.innerHTML = D.people.map((p, i) => `<button class="es-chip" aria-pressed="${i === D.cur}" style="--c:${COLORS[i]}" data-i="${i}">${esc(p.name)} <span>${p.fields.length}</span></button>`).join(''); };
    chips.onclick = e => { const b = e.target.closest('[data-i]'); if (b) { D.cur = +b.dataset.i; drawChips(); } };
    const boxes = el => {
      el.querySelectorAll('.es-box').forEach(b => b.remove());
      D.people.forEach((p, i) => p.fields.filter(f => f.page === +el.dataset.p).forEach(f => {
        const b = document.createElement('div'); b.className = 'es-box'; b.style.setProperty('--c', COLORS[i]); b._f = f; b._p = p;
        b.innerHTML = `<span>${esc(p.name)}</span><button class="x" title="Remove" aria-label="Remove box">×</button><i class="rs"></i>`;
        const put = () => Object.assign(b.style, { left: f.x * 100 + '%', top: f.y * 100 + '%', width: f.w * 100 + '%', height: f.h * 100 + '%' }); b._put = put; put(); el.append(b);
      }));
    };
    const cl = (v, a, b) => Math.max(a, Math.min(b, v));
    io = await drawPages(pages, pdf, el => {
      boxes(el);
      el.onclick = e => {
        if (e.target.closest('.es-box') || el._drag) return;
        const r = el.getBoundingClientRect(), w = Math.min(.45, 170 / el._w), h = Math.min(.3, 58 / el._h);
        D.people[D.cur].fields.push({ page: +el.dataset.p, w, h, x: cl((e.clientX - r.left) / r.width - w / 2, 0, 1 - w), y: cl((e.clientY - r.top) / r.height - h / 2, 0, 1 - h) });
        boxes(el); drawChips(); fail('');
      };
      el.onpointerdown = e => {
        const b = e.target.closest('.es-box'); if (!b) return;
        if (e.target.closest('.x')) return;
        e.preventDefault(); b.setPointerCapture(e.pointerId);
        const r = el.getBoundingClientRect(), f = b._f, s = { ...f }, X = e.clientX, Y = e.clientY, size = !!e.target.closest('.rs');
        b.onpointermove = m => {
          const dx = (m.clientX - X) / r.width, dy = (m.clientY - Y) / r.height; el._drag = true;
          if (size) { f.w = cl(s.w + dx, .08, 1 - f.x); f.h = cl(s.h + dy, .025, 1 - f.y); } else { f.x = cl(s.x + dx, 0, 1 - f.w); f.y = cl(s.y + dy, 0, 1 - f.h); }
          b._put();
        };
        b.onpointerup = b.onpointercancel = () => { b.onpointermove = null; setTimeout(() => { el._drag = false; }); };
      };
      el.addEventListener('click', e => { const x = e.target.closest('.x'); if (!x) return; e.stopPropagation(); const b = x.parentNode; b._p.fields.splice(b._p.fields.indexOf(b._f), 1); boxes(el); drawChips(); }, true);
    });
    drawChips();
    body.querySelector('#back').onclick = () => { io.disconnect(); stepPeople(); };
    const btn = body.querySelector('#send');
    btn.onclick = async () => {
      const miss = D.people.findIndex(p => !p.fields.length);
      if (miss >= 0) { D.cur = miss; drawChips(); return fail(`Tap the page to add a box for ${D.people[miss].name}.`); }
      if (!await confirmBox('Send for signature?', `${D.people.map(p => `${p.name} (${p.email})`).join(', ')} will get an email with a private link to "${D.title}". The document can't be changed after this.`, 'Send')) return;
      btn.disabled = true; btn.textContent = 'Sending…'; fail('');
      const fd = new FormData();
      fd.append('meta', JSON.stringify({ title: D.title, sender: D.sender, note: D.note, days: D.days, signers: D.people }));
      fd.append('pdf', new Blob([bytes], { type: 'application/pdf' }), 'document.pdf');
      try { const r = await api('/api/sign/requests', { body: fd }); close(); openList(toast, r.id); }
      catch (e) {
        btn.disabled = false; btn.textContent = 'Send for signature';
        if (e.code === 401) { const ok = await signedIn().catch(() => null); return fail(ok ? 'Signed in. Press Send again.' : 'Sign in to send.'); }
        fail(e.message);
      }
    };
  }
  stepPeople();
}

// ---------- sent requests ----------
const STATUS = { open: 'Waiting', sealing: 'Sealing', done: 'Completed', declined: 'Declined', cancelled: 'Cancelled', expired: 'Expired' };
export async function openList(toast, openId) {
  let me; try { me = await signedIn(); } catch (e) { return toast(e.message, 6000); }
  if (!me) return;
  const o = overlay('Sent for signature'), body = o.querySelector('.es-body'); let timer, open = openId, last = '';
  o.querySelector('#esClose').onclick = () => { clearTimeout(timer); o.remove(); };
  const person = (r, s) => s.status === 'signed' ? `Signed ${day(s.signed)}` : r.status !== 'open' ? 'Not signed' : s.locked ? 'Locked after 5 wrong tries' : { sending: 'Sending the email…', failed: "The email couldn't be delivered", sent: 'Waiting' }[s.mail] || 'Waiting';
  async function load() {
    clearTimeout(timer); if (!o.isConnected) return;
    let d; try { d = await api('/api/sign/requests'); } catch (e) { body.innerHTML = `<p class="es-empty">${esc(e.message)}</p>`; return; }
    const ev = open && d.requests.some(r => r.id === open) ? (await api('/api/sign/requests/' + open).catch(() => ({ events: [] }))).events : [];
    const h = d.requests.length ? `<div class="es-list">${d.requests.map(r => `<article data-r="${r.id}"><div class="es-top"><h3>${esc(r.title)}</h3><span class="es-st ${r.status}">${STATUS[r.status]}</span></div>
      <p class="es-note">Sent ${day(r.made)}${r.status === 'open' ? `. Link works until ${day(r.expires)}` : r.deletes ? `. Deleted from the server ${day(r.deletes)}, so keep your copy` : ''}</p>
      <ul>${r.signers.map(s => `<li><span><b>${esc(s.name)}</b> ${esc(s.email)}<br><small>${person(r, s)}</small></span>${r.status === 'open' && s.status === 'waiting' ? `<button class="ghost sm" data-again="${s.idx}">Send new link</button>` : ''}</li>`).join('')}</ul>
      ${open === r.id ? `<ol class="es-ev">${ev.map(e => `<li><time>${day(e.at)}</time> ${esc(e.who)}: ${esc(e.what)}</li>`).join('')}</ol>` : ''}
      <div class="es-acts">${r.status === 'done' ? '<button class="primary sm" data-get>Download signed PDF</button>' : ''}<button class="ghost sm" data-hist>${open === r.id ? 'Hide history' : 'History'}</button>${r.status === 'open' ? '<button class="ghost sm" data-cancel>Cancel request</button>' : r.status !== 'sealing' ? '<button class="ghost sm" data-del>Delete</button>' : ''}</div></article>`).join('')}</div>`
      : '<p class="es-empty">Nothing sent yet. Open a PDF, then choose Request signatures.</p>';
    if (h !== last) { body.innerHTML = h; last = h; }
    if (d.requests.some(r => ['open', 'sealing'].includes(r.status))) timer = setTimeout(load, 6000);
  }
  body.onclick = async e => {
    const b = e.target.closest('button'), id = b?.closest('[data-r]')?.dataset.r; if (!id) return;
    const u = '/api/sign/requests/' + id;
    try {
      if ('get' in b.dataset) { location.href = u + '/file'; return; }
      if ('hist' in b.dataset) open = open === id ? null : id;
      if (b.dataset.again) { b.disabled = true; await api(`${u}/again/${b.dataset.again}`, { method: 'POST' }); toast('A new link is on its way. The old one stopped working.'); }
      if ('cancel' in b.dataset) { if (!await confirmBox('Cancel this request?', 'The signing links stop working right away.', 'Cancel request', true)) return; await api(u + '/cancel', { method: 'POST' }); }
      if ('del' in b.dataset) { if (!await confirmBox('Delete this request?', 'The document and its history are removed from the server. This can\'t be undone.', 'Delete', true)) return; await api(u, { method: 'DELETE' }); }
    } catch (x) { toast(x.message, 5000); }
    last = ''; load();
  };
  load();
}
