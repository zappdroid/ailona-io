// The page a client opens from the email: 4 ID characters, read, sign, done.
import { openPdfProxy } from './load.js?v=202612311851';
import { signatureDialog, modal } from './dialogs.js?v=202612311851';
import { drawPages } from './esign.js?v=202612311851';

const $ = s => document.querySelector(s), main = $('#sg');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const link = location.hash.slice(1); let pass = '';
async function call(path, body, raw) {
  let r;
  try { r = await fetch('/api/sign/me' + path, { method: body ? 'POST' : 'GET', headers: { 'X-Sign-Link': link, ...(pass ? { 'X-Sign-Pass': pass } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }); }
  catch { throw new Error('No connection. Check your internet and try again.'); }
  if (r.ok && raw) return new Uint8Array(await r.arrayBuffer());
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Try again in a minute.'), { code: r.status });
  return d;
}
const card = h => { main.className = 'sg-card'; main.innerHTML = h; };
const stop = (t, p) => card(`<h1>${esc(t)}</h1><p>${esc(p)}</p>`);

async function start() {
  if (!link) return stop('This link is incomplete', 'Open it again from the button in your email.');
  let d; try { d = await call(''); } catch (e) { return stop("This link can't be opened", e.message); }
  if (['cancelled', 'declined', 'expired'].includes(d.request)) return stop('This request is closed', `Ask ${d.sender} if you still need to sign.`);
  if (d.locked) return stop('This link is locked', `There were too many wrong tries. Ask ${d.sender} to send you a new link.`);
  askCode(d);
}
function askCode(d, note = '') {
  const eid = d.id_type === 'eid';
  card(`<h1>Hello ${esc(d.name)}</h1><p>${esc(d.sender)} sent you a document${d.status === 'signed' ? ' that you have signed' : ' to sign'}. To open it, type the last 4 ${eid ? 'digits of your Emirates ID number' : 'characters of your passport number'}.</p>
    <form><label for="code">${eid ? 'Last 4 digits of your Emirates ID number' : 'Last 4 characters of your passport number'}</label><input id="code" class="sg-code" maxlength="5" autocomplete="off" autocapitalize="characters" inputmode="${eid ? 'numeric' : 'text'}">
    <p class="sg-hint">${eid ? 'The number starts with 784 and is on the front of the card. Example: 784-1990-1234<b>567-8</b>' : 'The number is on the photo page of your passport.'}</p>
    <p class="es-err" role="alert">${esc(note)}</p><button class="primary">Open the document</button></form>`);
  $('#code').focus();
  $('form').onsubmit = async e => {
    e.preventDefault(); const b = $('form button'); b.disabled = true;
    try { const r = await call('/open', { code: $('#code').value }); pass = r.pass; await show(r, d); }
    catch (x) { if (x.code === 423) return stop('This link is locked', x.message); if ($('form')) { $('form .es-err').textContent = x.message; b.disabled = false; $('#code').select(); } else stop("The document couldn't be opened", x.message); }
  };
}
async function show(r, d) {
  if (r.request === 'done') return done(true, r);
  if (r.status === 'signed') return waiting(r);
  const { pdf } = await openPdfProxy(await call('/pdf', null, true), false);
  main.className = 'sg-doc';
  main.innerHTML = `<div class="sg-head"><h1>${esc(r.title)}</h1><p>From ${esc(r.sender)}${r.others.length ? `. Also signing: ${esc(r.others.join(', '))}` : ''}</p>${r.note ? `<p class="sg-msg">${esc(r.note)}</p>` : ''}</div><div class="es-pages"></div>
    <div class="sg-foot"><p class="es-err" role="alert"></p><label class="sg-agree"><input type="checkbox" id="agree"> <span>I have read this document and agree to sign it electronically.</span></label>
    <div class="sg-btns"><button class="ghost" id="no">Decline</button><button class="ghost" id="next">Go to signature</button><button class="primary" id="go">Add signature</button></div></div>`;
  let image = null, at = -1; const boxes = [], go = $('#go'), fail = t => { $('.sg-foot .es-err').textContent = t; };
  const add = async () => {
    const s = await signatureDialog({ lead: 'It goes in every place marked for you in this document.', ok: 'Use this signature', save: false }); if (!s) return;
    let c = s.canvas;
    if (s.file) { try { const b = await createImageBitmap(s.file), k = Math.min(1, 1400 / b.width); c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); } catch { return fail('That image could not be read.'); } }
    image = c.toDataURL('image/png'); boxes.forEach(b => { b.innerHTML = `<img alt="Your signature" src="${image}">`; b.classList.add('full'); }); go.textContent = 'Finish signing'; fail('');
  };
  await drawPages($('.es-pages'), pdf, (el, i) => r.fields.filter(f => f.page === i).forEach(f => {
    const b = document.createElement('button'); b.className = 'sg-box'; b.textContent = 'Sign here'; Object.assign(b.style, { left: f.x * 100 + '%', top: f.y * 100 + '%', width: f.w * 100 + '%', height: f.h * 100 + '%' });
    b.onclick = add; boxes.push(b); el.append(b);
  }));
  $('#next').onclick = () => { at = (at + 1) % boxes.length; boxes[at].scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  go.onclick = async () => {
    if (!image) return add();
    if (!$('#agree').checked) { fail('Tick the box to agree, then finish.'); $('#agree').focus(); return; }
    go.disabled = true; go.textContent = 'Signing…';
    try { const x = await call('/sign', { agree: true, image }); x.last ? sealing(r) : waiting(r); }
    catch (x) { if (x.code === 401) return askCode(d, 'Your session ended before signing. Type the 4 characters again.'); go.disabled = false; go.textContent = 'Finish signing'; fail(x.message); }
  };
  $('#agree').onchange = () => fail('');
  $('#no').onclick = async () => {
    const why = await modal(`<h2>Decline to sign?</h2><p class="lead">This closes the request for everybody, and ${esc(r.sender)} is told.</p><label class="f">Reason (optional)<textarea id="why" maxlength="300"></textarea></label><div class="actions"><button class="ghost" data-res="cancel">Go back</button><button class="primary danger" data-res="ok">Decline</button></div>`, { onSubmit: m => ({ why: m.querySelector('#why').value }) });
    if (!why) return;
    try { await call('/decline', why); stop('You declined to sign', `${r.sender} has been told.`); } catch (x) { fail(x.message); }
  };
  scrollTo(0, 0);
}
function waiting() { stop('You have signed', 'The other people still need to sign. When they have, you will get the sealed copy by email.'); }
async function sealing(r) {
  card('<h1>You have signed</h1><p>Sealing the document…</p>');
  for (let i = 0; i < 40; i++) { await new Promise(x => setTimeout(x, 1500)); try { if ((await call('')).request === 'done') return done(false, r); } catch {} }
  stop('You have signed', 'The sealed copy will reach you by email shortly.');
}
function done(back, r) {
  card(`<h1>${back ? 'Everybody has signed' : 'All signed'}</h1><p>The sealed copy is on its way to your email. You can also download it now.</p><p class="es-err" role="alert"></p><button class="primary" id="dl">Download signed PDF</button>`);
  $('#dl').onclick = async () => {
    try { const u = URL.createObjectURL(new Blob([await call('/pdf', null, true)], { type: 'application/pdf' })), a = document.createElement('a'); a.href = u; a.download = r.title.replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ') + ' (signed).pdf'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 30000); }
    catch (x) { $('.es-err').textContent = x.message; }
  };
}
addEventListener('hashchange', () => location.reload());
start();
