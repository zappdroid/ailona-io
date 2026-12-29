import { GeminiLive, Mic, Speaker, b64FromBuffer } from './live.js';
import { systemPrompt, TOOLS, formatElements, RISKY, BUILTIN_RECIPES } from './agent.js';

const $ = id => document.getElementById(id);
const DEFAULTS = { apiKey: '', model: 'gemini-3.8-live', voice: '', confirmRisky: true, showTags: false, autoMic: true, teach: false, muted: false };
let cfg = { ...DEFAULTS };
let live = null, mic = null;
const speaker = new Speaker();
let frameTimer = null, lastFrameSig = '', lastFrameAt = 0;
let connecting = null;
let lastUserMove = 0;
let taskLog = [];          // what the user asked + what Swoop did, for "Save as recipe"
let lastSwoopMsg = null, lastUserMsg = null, heardBuf = '';

// ---------- storage ----------
async function load() {
  const s = await chrome.storage.local.get(['cfg', 'recipes']);
  cfg = { ...DEFAULTS, ...(s.cfg || {}) };
  return s.recipes || [];
}
const saveCfg = () => chrome.storage.local.set({ cfg });
async function getRecipes() { return (await chrome.storage.local.get('recipes')).recipes || []; }
async function setRecipes(r) { await chrome.storage.local.set({ recipes: r }); }

// ---------- log UI ----------
const log = $('log');
function scrollDown() { log.scrollTop = log.scrollHeight; }
function add(cls, text) {
  log.querySelector('.hello')?.remove();
  const d = document.createElement('div'); d.className = cls; d.textContent = text;
  log.appendChild(d); scrollDown(); return d;
}
function userSaid(text, append) {
  lastSwoopMsg = null;
  if (append && lastUserMsg) { lastUserMsg.textContent += text; scrollDown(); return; }
  lastUserMsg = add('msg user', text);
}
function swoopSaid(text) {
  lastUserMsg = null;
  if (!lastSwoopMsg) lastSwoopMsg = add('msg swoop', '');
  lastSwoopMsg.textContent += text; scrollDown();
}
function action(text, bad) { lastSwoopMsg = null; add('act' + (bad ? ' bad' : ''), text); }
function status(text, kind = '') { $('statusText').textContent = text; $('status').className = 'status ' + kind; }

// ---------- talking to the tab ----------
const bg = (type, extra = {}) => chrome.runtime.sendMessage({ to: 'bg', type, ...extra });
const page = payload => bg('page', { payload });

async function frame() {
  if (!live || !live.ready) return;
  const r = await bg('capture', { quality: 55 }).catch(() => null);
  if (!r || !r.ok) return;
  const blob = await (await fetch(r.dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.drawImage(bmp, 0, 0, w, h);
  // skip identical frames (saves tokens) but still send one every 5 s
  const t = new OffscreenCanvas(16, 9).getContext('2d'); t.drawImage(bmp, 0, 0, 16, 9);
  const d = t.getImageData(0, 0, 16, 9).data; let sig = '';
  for (let i = 0; i < d.length; i += 4) sig += ((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4)).toString(36);
  const now = Date.now();
  if (sig === lastFrameSig && now - lastFrameAt < 5000) return;
  lastFrameSig = sig; lastFrameAt = now;
  const jpg = await c.convertToBlob({ type: 'image/jpeg', quality: 0.6 });
  live.sendFrame(b64FromBuffer(await jpg.arrayBuffer()));
}

// ---------- session ----------
async function connect() {
  if (live && live.ready) return live;
  if (connecting) return connecting;
  if (!cfg.apiKey) { openDrawer('settings'); status('Add your Gemini API key to start.', 'err'); throw new Error('no key'); }
  connecting = (async () => {
    status('Connecting…', 'busy');
    const recipes = [...BUILTIN_RECIPES, ...(await getRecipes())];
    const recipesNote = 'Saved recipes the user may ask for by name: ' + recipes.map(r => '"' + r.name + '"').join(', ') + '. When asked to run one, the app sends you its steps.';
    const l = new GeminiLive({ apiKey: cfg.apiKey, model: cfg.model || DEFAULTS.model, voice: cfg.voice, wsUrl: cfg.devWsUrl || '', system: systemPrompt({ teach: cfg.teach, recipesNote }), tools: TOOLS });
    wire(l);
    await l.connect();
    live = l;
    speaker.muted = cfg.muted;
    status(cfg.teach ? 'Live · Teach mode' : 'Live · watching this tab', 'live');
    $('stopBtn').disabled = false;
    page({ cmd: 'session', on: true }).catch(() => {});
    frameTimer = setInterval(() => frame().catch(() => {}), 1000);
    frame().catch(() => {});
    if (cfg.autoMic && !mic) startMic().catch(() => {});
    return l;
  })();
  try { return await connecting; }
  catch (e) { if (e.message !== 'no key') { status(e.message, 'err'); add('msg err', e.message); } throw e; }
  finally { connecting = null; }
}

function wire(l) {
  l.addEventListener('audio', e => speaker.play(e.detail));
  l.addEventListener('interrupted', () => speaker.flush());
  l.addEventListener('said', e => swoopSaid(e.detail));
  l.addEventListener('text', e => swoopSaid(e.detail));
  l.addEventListener('heard', e => { userSaid(e.detail, !!lastUserMsg); heardBuf += e.detail; });
  l.addEventListener('turnComplete', () => { lastSwoopMsg = null; lastUserMsg = null; if (heardBuf.trim()) taskLog.push('User said: ' + heardBuf.trim()); heardBuf = ''; });
  l.addEventListener('toolCall', e => runTools(e.detail));
  l.addEventListener('goAway', () => status('Session ending soon (Gemini time limit)…', 'busy'));
  l.addEventListener('close', e => { if (live === l) endSession('Session ended: ' + e.detail.reason + '. Tap the mic or type to start again.'); });
}

function endSession(msg) {
  clearInterval(frameTimer); frameTimer = null;
  if (mic) { mic.stop(); mic = null; }
  $('micBtn').classList.remove('on');
  speaker.flush();
  const l = live; live = null; l && l.close();
  $('stopBtn').disabled = true;
  hideConfirm(false);
  page({ cmd: 'session', on: false }).catch(() => {});
  status(msg || 'Stopped.', '');
}

async function startMic() {
  try {
    mic = new Mic(buf => live && live.ready && live.sendAudio(buf), lv => $('micBtn').style.setProperty('--lv', 1 + Math.min(0.5, lv * 2)));
    await mic.start();
    $('micBtn').classList.add('on');
  } catch (e) {
    mic = null;
    if (e.name === 'NotAllowedError' || e.name === 'NotFoundError' || e.name === 'SecurityError') {
      add('msg err', 'Swoop needs microphone access. A tab will open to ask for it. Allow it, then tap the mic again.');
      chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
    } else add('msg err', 'Mic error: ' + e.message);
  }
}

// ---------- tools ----------
let confirmResolve = null;
function askConfirm(text) {
  return new Promise(res => {
    confirmResolve = res;
    $('confirmText').textContent = text;
    $('confirm').hidden = false;
    clearTimeout(askConfirm.t);
    askConfirm.t = setTimeout(() => hideConfirm(false), 60000);
  });
}
function hideConfirm(v) { $('confirm').hidden = true; if (confirmResolve) { const r = confirmResolve; confirmResolve = null; r(v); } }

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function yieldToUser() { while (Date.now() - lastUserMove < 1200) await sleep(200); }

async function runTool(name, a) {
  const teachBlocked = cfg.teach && ['click', 'type_text', 'select_option', 'press_key'].includes(name);
  if (teachBlocked) return { ok: false, error: 'Teach mode is on: do not act, point_at the element and explain instead.' };
  if (['click', 'type_text', 'select_option', 'press_key', 'scroll'].includes(name)) await yieldToUser();
  switch (name) {
    case 'get_elements': {
      const r = await page({ cmd: 'list', tags: cfg.showTags });
      if (!r.ok) return r;
      action('Looked at the page (' + r.elements.length + ' elements)');
      return { ok: true, page: formatElements(r) };
    }
    case 'read_page_text': { const r = await page({ cmd: 'text' }); if (r.ok) action('Read the page'); return r; }
    case 'click': {
      const d = await page({ cmd: 'describe', id: a.id });
      if (!d.ok) return d;
      if (cfg.confirmRisky && RISKY.test(d.label)) {
        const yes = await askConfirm(`Swoop wants to click “${d.label}”. Allow?`);
        if (!yes) { action('Blocked: ' + d.label, true); return { ok: false, error: 'The user blocked this click. Ask what they want instead.' }; }
      }
      const r = await page({ cmd: 'click', id: a.id });
      action('Clicked ' + (r.clicked ? '“' + r.clicked + '”' : '#' + a.id), !r.ok);
      taskLog.push('Clicked "' + (d.label || a.id) + '"');
      await sleep(400);
      return r;
    }
    case 'type_text': {
      if (a.press_enter && cfg.confirmRisky) {
        const d = await page({ cmd: 'describe', id: a.id });
        if (d.ok && d.inForm && RISKY.test(d.label)) {
          if (!(await askConfirm(`Swoop wants to type and press Enter in “${d.label}” (this may send it). Allow?`))) return { ok: false, error: 'The user blocked this.' };
        }
      }
      const r = await page({ cmd: 'type', id: a.id, text: a.text, clear: a.clear !== false, enter: !!a.press_enter });
      action('Typed “' + String(a.text).slice(0, 40) + (String(a.text).length > 40 ? '…' : '') + '”', !r.ok);
      taskLog.push('Typed "' + String(a.text).slice(0, 80) + '"');
      if (a.press_enter) await sleep(600);
      return r;
    }
    case 'select_option': { const r = await page({ cmd: 'select', id: a.id, option: a.option }); action('Chose “' + a.option + '”', !r.ok); taskLog.push('Chose "' + a.option + '"'); return r; }
    case 'scroll': { const r = await page({ cmd: 'scroll', direction: a.direction, amount: a.amount }); action('Scrolled ' + a.direction, !r.ok); return r; }
    case 'press_key': { const r = await page({ cmd: 'key', key: a.key }); action('Pressed ' + a.key, !r.ok); return r; }
    case 'open_url': { const r = await bg('open', { url: a.url }); action('Opened ' + a.url, !r.ok); taskLog.push('Opened ' + a.url); if (r.ok) page({ cmd: 'session', on: true }).catch(() => {}); return r; }
    case 'go_back': { const r = await bg('back'); action('Went back', !r.ok); return r; }
    case 'point_at': { const r = await page({ cmd: 'point', id: a.id, note: a.note, keep: !!a.keep_others }); action('Pointed' + (a.note ? ': ' + a.note : ''), !r.ok); return r; }
    case 'clear_pointers': return page({ cmd: 'clear' });
    case 'wait': { const s = Math.max(1, Math.min(10, Number(a.seconds) || 2)); await sleep(s * 1000); return { ok: true }; }
    case 'task_done': {
      action((a.success === false ? 'Could not finish: ' : 'Done: ') + a.summary, a.success === false);
      $('doneText').textContent = a.summary;
      $('doneBar').hidden = false;
      page({ cmd: 'clear' }).catch(() => {});
      return { ok: true };
    }
    default: return { ok: false, error: 'Unknown tool ' + name };
  }
}

async function runTools(calls) {
  const responses = [];
  for (const c of calls) {
    let result;
    try { result = await runTool(c.name, c.args || {}); }
    catch (e) { result = { ok: false, error: String(e.message || e) }; }
    if (result && result.ok === false) action(c.name + ': ' + result.error, true);
    responses.push({ id: c.id, name: c.name, response: result });
    if (!live) return;
  }
  live && live.sendToolResponses(responses);
}

// ---------- user input ----------
async function sendTask(text) {
  text = text.trim(); if (!text) return;
  $('doneBar').hidden = true;
  userSaid(text);
  taskLog.push('User asked: ' + text);
  try { await connect(); } catch { return; }
  live.sendText(text);
}

$('composer').addEventListener('submit', e => { e.preventDefault(); const t = $('input').value; $('input').value = ''; autoGrow(); sendTask(t); });
$('input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('composer').requestSubmit(); } });
function autoGrow() { const i = $('input'); i.style.height = 'auto'; i.style.height = Math.min(140, i.scrollHeight) + 'px'; }
$('input').addEventListener('input', autoGrow);

$('micBtn').addEventListener('click', async () => {
  speaker.ensure();
  if (mic) { mic.stop(); mic = null; $('micBtn').classList.remove('on'); if (live) status('Live · mic off (type to talk)', 'live'); return; }
  try { await connect(); } catch { return; }
  if (!mic) await startMic();
});
$('stopBtn').addEventListener('click', () => endSession('Stopped. Tap the mic or type to start again.'));
$('muteBtn').addEventListener('click', () => {
  cfg.muted = !cfg.muted; speaker.muted = cfg.muted; if (cfg.muted) speaker.flush();
  $('muteBtn').textContent = cfg.muted ? '🔇' : '🔊'; saveCfg();
});
$('confirmYes').addEventListener('click', () => hideConfirm(true));
$('confirmNo').addEventListener('click', () => hideConfirm(false));

function setMode(teach) {
  if (cfg.teach === teach) return;
  cfg.teach = teach; saveCfg();
  $('modeDo').classList.toggle('on', !teach); $('modeTeach').classList.toggle('on', teach);
  if (live) { endSession(teach ? 'Teach mode on. Tap the mic or type to start.' : 'Do-it mode on. Tap the mic or type to start.'); }
  else status(teach ? 'Teach mode: Swoop points, you click.' : 'Do-it mode: Swoop does the clicking.');
}
$('modeDo').addEventListener('click', () => setMode(false));
$('modeTeach').addEventListener('click', () => setMode(true));

// stop from the page (Esc twice) and user mouse movement
chrome.runtime.onMessage.addListener(m => {
  if (m && m.from === 'page' && m.type === 'stop' && live) endSession('Stopped (Esc pressed twice).');
  if (m && m.from === 'page' && m.type === 'userMoved') lastUserMove = Date.now();
});
// keep the glow on the tab the user switches to
chrome.tabs.onActivated.addListener(() => { if (live) { page({ cmd: 'session', on: true }).catch(() => {}); lastFrameSig = ''; } });

// ---------- drawers ----------
function openDrawer(id) { ['recipes', 'settings', 'editor'].forEach(d => $(d).hidden = d !== id); if (id === 'settings') fillSettings(); if (id === 'recipes') renderRecipes(); }
const closeDrawers = () => ['recipes', 'settings', 'editor'].forEach(d => $(d).hidden = true);
$('settingsBtn').addEventListener('click', () => openDrawer('settings'));
$('recipesBtn').addEventListener('click', () => openDrawer('recipes'));
$('settingsClose').addEventListener('click', closeDrawers);
$('recipesClose').addEventListener('click', closeDrawers);
$('editorClose').addEventListener('click', () => openDrawer('recipes'));

function fillSettings() {
  $('apiKey').value = cfg.apiKey; $('model').value = cfg.model; $('voice').value = cfg.voice;
  $('confirmRisky').checked = cfg.confirmRisky; $('showTags').checked = cfg.showTags; $('autoMic').checked = cfg.autoMic;
  $('ver').textContent = chrome.runtime.getManifest().version;
}
$('saveSettings').addEventListener('click', () => {
  Object.assign(cfg, { apiKey: $('apiKey').value.trim(), model: $('model').value.trim() || DEFAULTS.model, voice: $('voice').value, confirmRisky: $('confirmRisky').checked, showTags: $('showTags').checked, autoMic: $('autoMic').checked });
  saveCfg(); closeDrawers();
  if (live) endSession('Settings saved. Tap the mic or type to start again.'); else status('Settings saved. Ready.');
});

// ---------- recipes ----------
async function renderRecipes() {
  const ul = $('recipeList'); ul.innerHTML = '';
  const all = [...BUILTIN_RECIPES, ...(await getRecipes())];
  for (const r of all) {
    const li = document.createElement('li');
    const run = document.createElement('button'); run.className = 'run'; run.textContent = r.name; run.title = 'Run';
    run.onclick = () => runRecipe(r);
    li.appendChild(run);
    if (r.builtin) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = 'built-in'; li.appendChild(t); }
    const edit = document.createElement('button'); edit.className = 'icon small'; edit.textContent = '✎'; edit.title = r.builtin ? 'View / copy' : 'Edit';
    edit.onclick = () => editRecipe(r);
    li.appendChild(edit);
    ul.appendChild(li);
  }
}
let editing = null;
function editRecipe(r) {
  editing = r && !r.builtin ? r : null;
  $('editorTitle').textContent = editing ? 'Edit recipe' : r ? 'Copy of built-in recipe' : 'New recipe';
  $('recName').value = r ? (r.builtin ? r.name + ' (my version)' : r.name) : '';
  $('recSteps').value = r ? r.steps : '';
  $('recDelete').hidden = !editing;
  openDrawer('editor');
}
$('newRecipe').addEventListener('click', () => editRecipe(null));
$('recSave').addEventListener('click', async () => {
  const name = $('recName').value.trim(), steps = $('recSteps').value.trim();
  if (!name || !steps) return;
  const list = await getRecipes();
  if (editing) Object.assign(list.find(x => x.id === editing.id) || {}, { name, steps });
  else list.push({ id: 'r' + Date.now(), name, steps });
  await setRecipes(list); openDrawer('recipes');
});
$('recDelete').addEventListener('click', async () => {
  if (!editing) return;
  await setRecipes((await getRecipes()).filter(x => x.id !== editing.id)); openDrawer('recipes');
});
async function runRecipe(r) {
  closeDrawers();
  sendTask(`Run my recipe "${r.name}". Steps:\n${r.steps}`);
}
$('saveRecipe').addEventListener('click', () => {
  const steps = 'Repeat this task the way it was done last time, adapting to what is on screen:\n' + taskLog.slice(-40).map((s, i) => (i + 1) + '. ' + s).join('\n');
  editing = null;
  $('editorTitle').textContent = 'Save as recipe';
  $('recName').value = $('doneText').textContent.slice(0, 60);
  $('recSteps').value = steps;
  $('recDelete').hidden = true;
  $('doneBar').hidden = true;
  taskLog = [];
  openDrawer('editor');
});

// ---------- start ----------
load().then(() => {
  $('modeDo').classList.toggle('on', !cfg.teach); $('modeTeach').classList.toggle('on', cfg.teach);
  $('muteBtn').textContent = cfg.muted ? '🔇' : '🔊';
  if (!cfg.apiKey) status('First, add your Gemini API key in Settings ⚙', 'err');
});
