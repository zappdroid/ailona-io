import { GeminiLive, Mic, Speaker, b64FromBuffer } from './live.js';
import { systemPrompt, TOOLS, formatElements, HARD, SOFT, BUILTIN_RECIPES } from './agent.js';

const $ = id => document.getElementById(id);
const DEFAULTS = {
  apiKey: '', model: 'gemini-3.8-live', voice: '', custom: '',
  where: 'here', speed: 'balanced', theme: 'aqua', review: 'countdown',
  showTags: false, autoMic: true, chime: true, idle: 30, askAfter: 15, rate: '',
  teach: false, muted: false
};
let cfg = { ...DEFAULTS };
let live = null, mic = null, connecting = null;
const speaker = new Speaker();
let myWindowId = null;
let work = null;                 // { tabId, windowId } when Swoop has its own window
let glowTabId = null;
let frameTimer = null, tickTimer = null, lastFrameSig = '', lastFrameAt = 0;
let lastUserActive = 0, lastActivity = 0, stoppedUntil = 0, paused = false;
let userEnded = false, reconnects = [];
let taskActive = false, lastToolAt = 0;  // a task is running (Swoop is using tools)
let sessionSec = 0, limitHits = 0, usage = { day: '', sec: 0 };
let history = [];                // short lines of the conversation, replayed on reconnect
let taskLog = [];                // what happened since the last finished task (for "Save as recipe")
let lastSwoopMsg = null, lastUserMsg = null, heardBuf = '', saidBuf = '';
const BLOCKED = /^(chrome|edge|about|chrome-extension|devtools|view-source|chrome-search):|^https:\/\/chromewebstore\.google\.com/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- storage ----------
async function load() {
  const s = await chrome.storage.local.get(['cfg', 'usage']);
  cfg = { ...DEFAULTS, ...(s.cfg || {}) };
  usage = s.usage || usage;
  const today = new Date().toISOString().slice(0, 10);
  if (usage.day !== today) usage = { day: today, sec: 0 };
}
const saveCfg = () => chrome.storage.local.set({ cfg });
const saveUsage = () => chrome.storage.local.set({ usage });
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
function action(text, bad) { lastSwoopMsg = null; add('act' + (bad ? ' bad' : ''), text); history.push('Swoop did: ' + text); }
function status(text, kind = '') { $('statusText').textContent = text; $('status').className = 'status ' + kind; }
const mmss = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
function drawMeter() {
  if (!live && !sessionSec && !usage.sec) { $('meter').textContent = ''; return; }
  let t = (live || sessionSec ? '⏱ ' + mmss(sessionSec) + ' · ' : '') + 'today ' + Math.round(usage.sec / 60) + ' min';
  const rate = parseFloat(cfg.rate);
  if (rate > 0) t += ' · ≈$' + (usage.sec / 60 * rate).toFixed(2);
  $('meter').textContent = t;
}

// ---------- which tab Swoop works in ----------
async function workTab(create = true) {
  if (work) {
    try { const t = await chrome.tabs.get(work.tabId); if (t) return t; } catch {}
    work = null;
  }
  if (!create) return null;
  const [mine] = await chrome.tabs.query({ active: true, windowId: myWindowId });
  const url = mine && /^https?:/i.test(mine.url || '') ? mine.url : 'https://www.google.com/';
  // put it over the right part of the user's window (they can drag it to a second screen)
  let win;
  try {
    const me = await chrome.windows.get(myWindowId);
    const w = Math.max(800, Math.round((me.width || 1280) * 0.6)), h = Math.max(600, me.height || 800);
    win = await chrome.windows.create({ url, focused: false, type: 'normal', width: w, height: h, left: (me.left || 0) + Math.max(0, (me.width || w) - w), top: me.top || 0 });
  } catch {
    win = await chrome.windows.create({ url, focused: false, type: 'normal' });
  }
  work = { tabId: win.tabs[0].id, windowId: win.id };
  chrome.windows.update(myWindowId, { focused: true }).catch(() => {});
  await waitComplete(work.tabId, 12000);
  showPreview(true);
  action('Opened Swoop\'s own window');
  return chrome.tabs.get(work.tabId);
}
async function target(create = true) {
  if (cfg.where === 'own') return workTab(create);
  const [t] = await chrome.tabs.query({ active: true, windowId: myWindowId });
  return t;
}
function waitComplete(tabId, timeout = 10000) {
  return new Promise(resolve => {
    let done = false;
    const finish = () => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(fn); clearTimeout(t); resolve(); };
    const fn = (id, info) => { if (id === tabId && info.status === 'complete') finish(); };
    const t = setTimeout(finish, timeout);
    chrome.tabs.onUpdated.addListener(fn);
    chrome.tabs.get(tabId).then(tab => { if (tab.status === 'complete') setTimeout(() => { chrome.tabs.get(tabId).then(t2 => t2.status === 'complete' && finish()).catch(finish); }, 150); }).catch(finish);
  });
}
async function toTab(tabId, payload) {
  payload.speed = cfg.speed;
  try { return await chrome.tabs.sendMessage(tabId, payload); }
  catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    if (live) await chrome.tabs.sendMessage(tabId, { cmd: 'session', on: true, theme: cfg.theme }).catch(() => {});
    return await chrome.tabs.sendMessage(tabId, payload);
  }
}
async function page(payload) {
  const t = await target();
  if (!t) return { ok: false, error: 'No tab to work in.' };
  if (BLOCKED.test(t.url || '')) return { ok: false, error: 'Swoop cannot work on browser pages like ' + (t.url || '').split('/')[2] + '. Open a normal website.' };
  return toTab(t.id, payload);
}
async function glow(on) {
  const t = on ? await target(false) : null;
  if (glowTabId && (!t || t.id !== glowTabId)) toTab(glowTabId, { cmd: 'session', on: false }).catch(() => {});
  glowTabId = null;
  if (on && t && !BLOCKED.test(t.url || '')) { glowTabId = t.id; toTab(t.id, { cmd: 'session', on: true, theme: cfg.theme }).catch(() => {}); }
}
async function afterAction(tabId) {
  await sleep(150);
  await waitComplete(tabId, 8000);
  await toTab(tabId, { cmd: 'settle', max: 3000 }).catch(() => {});
}

// ---------- own-window preview ----------
function showPreview(on) { $('preview').hidden = !on; }
$('showWin').addEventListener('click', () => work && chrome.windows.update(work.windowId, { focused: true, state: 'normal' }).catch(() => {}));
$('previewImg').addEventListener('click', () => $('showWin').click());
$('bringHere').addEventListener('click', async () => {
  if (!work) return;
  const id = work.tabId;
  await chrome.tabs.move(id, { windowId: myWindowId, index: -1 }).catch(() => {});
  await chrome.tabs.update(id, { active: true }).catch(() => {});
  work = null; showPreview(false);
  setWhere('here', true);
});
chrome.windows.onRemoved.addListener(id => {
  if (work && work.windowId === id) { work = null; showPreview(false); if (live && cfg.where === 'own') action('Swoop\'s window was closed. It opens a new one when needed.'); }
});

// ---------- video frames ----------
async function frame() {
  if (!live || !live.ready || paused) return;
  const t = await target(false);
  if (!t || !t.active || BLOCKED.test(t.url || '')) return;
  let dataUrl;
  try { dataUrl = await chrome.tabs.captureVisibleTab(t.windowId, { format: 'jpeg', quality: 55 }); } catch { return; }
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.drawImage(bmp, 0, 0, w, h);
  // skip identical frames (saves money) but still send one every 5 s
  const tc = new OffscreenCanvas(16, 9).getContext('2d'); tc.drawImage(bmp, 0, 0, 16, 9);
  const d = tc.getImageData(0, 0, 16, 9).data; let sig = '';
  for (let i = 0; i < d.length; i += 4) sig += ((d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4)).toString(36);
  const now = Date.now();
  if (sig === lastFrameSig && now - lastFrameAt < 5000) return;
  lastFrameSig = sig; lastFrameAt = now;
  const jpg = await c.convertToBlob({ type: 'image/jpeg', quality: 0.6 });
  live.sendFrame(b64FromBuffer(await jpg.arrayBuffer()));
  if (cfg.where === 'own' && work && t.id === work.tabId) {
    const old = $('previewImg').src; $('previewImg').src = URL.createObjectURL(jpg); if (old.startsWith('blob:')) URL.revokeObjectURL(old);
    $('previewTitle').textContent = t.title || 'Swoop\'s window';
  }
}

// ---------- session ----------
async function connect() {
  if (live && live.ready) return live;
  if (connecting) return connecting;
  if (!cfg.apiKey) { openDrawer('settings'); status('Add your Gemini API key to start.', 'err'); throw new Error('no key'); }
  connecting = (async () => {
    status('Connecting…', 'busy');
    userEnded = false;
    const recipes = [...BUILTIN_RECIPES, ...(await getRecipes())];
    const recipesNote = 'Recipes the user may ask for by name: ' + recipes.map(r => '"' + r.name + '"').join(', ') + '. When one is run, the app sends you its steps.';
    const l = new GeminiLive({
      apiKey: cfg.apiKey, model: cfg.model || DEFAULTS.model, voice: cfg.voice, wsUrl: cfg.devWsUrl || '',
      system: systemPrompt({ teach: cfg.teach, ownWindow: cfg.where === 'own', custom: cfg.custom, recipesNote }), tools: TOOLS
    });
    wire(l);
    await l.connect();
    live = l;
    if (history.length) live.sendContext('Earlier in this conversation (context only; do not act on it now):\n' + history.slice(-40).join('\n'));
    speaker.muted = cfg.muted;
    paused = false; lastActivity = Date.now();
    status(cfg.teach ? 'Live · Teach mode' : cfg.where === 'own' ? 'Live · working in its own window' : 'Live · watching this tab', 'live');
    $('stopBtn').disabled = false; $('endBtn').disabled = false;
    if (cfg.where === 'own') await workTab(true);
    glow(true);
    frameTimer = setInterval(() => frame().catch(() => {}), 1000);
    tickTimer = setInterval(tick, 1000);
    frame().catch(() => {});
    if (cfg.autoMic && !mic) startMic().catch(() => {});
    return l;
  })();
  try { return await connecting; }
  catch (e) { if (e.message !== 'no key') { status(e.message, 'err'); add('msg err', e.message); } throw e; }
  finally { connecting = null; }
}

function wire(l) {
  l.addEventListener('audio', e => { lastActivity = Date.now(); speaker.play(e.detail); });
  l.addEventListener('interrupted', () => speaker.flush());
  l.addEventListener('said', e => { swoopSaid(e.detail); saidBuf += e.detail; lastActivity = Date.now(); });
  l.addEventListener('text', e => { swoopSaid(e.detail); saidBuf += e.detail; });
  l.addEventListener('heard', e => { userSaid(e.detail, !!lastUserMsg); heardBuf += e.detail; lastActivity = Date.now(); });
  l.addEventListener('turnComplete', () => {
    lastSwoopMsg = null; lastUserMsg = null;
    if (heardBuf.trim()) { history.push('User said: ' + heardBuf.trim()); taskLog.push('User said: ' + heardBuf.trim()); }
    if (saidBuf.trim()) history.push('Swoop said: ' + saidBuf.trim().slice(0, 300));
    heardBuf = ''; saidBuf = '';
    if (history.length > 120) history = history.slice(-80);
  });
  l.addEventListener('toolCall', e => { lastActivity = lastToolAt = Date.now(); if (!e.detail.every(c => c.name === 'task_done')) taskActive = true; runTools(e.detail); });
  l.addEventListener('goAway', () => status('Gemini is renewing the session…', 'busy'));
  l.addEventListener('close', e => {
    if (live !== l) return;
    const wasBusy = Date.now() - lastActivity < 20000;
    const micWasOn = !!mic;
    endSession({ msg: 'Session ended: ' + e.detail.reason + '. Talk or type to continue. Swoop remembers the conversation.' });
    reconnects = reconnects.filter(t => Date.now() - t < 60000);
    if (!userEnded && wasBusy && reconnects.length < 3) {
      reconnects.push(Date.now());
      status('Reconnecting…', 'busy');
      connect().then(() => { live.sendText('[The connection was renewed. If you were in the middle of a task, continue it.]'); if (micWasOn && !mic) startMic(); }).catch(() => {});
    }
  });
}

function endSession({ msg, clear } = {}) {
  clearInterval(frameTimer); clearInterval(tickTimer); frameTimer = tickTimer = null;
  if (mic) { mic.stop(); mic = null; chime(false); }
  $('micBtn').classList.remove('on');
  speaker.flush();
  taskActive = false;
  const l = live; live = null; l && l.close();
  $('stopBtn').disabled = true; $('endBtn').disabled = true;
  closeReview(false); $('limit').hidden = true;
  glow(false);
  if (clear) { history = []; taskLog = []; sessionSec = 0; limitHits = 0; }
  saveUsage(); drawMeter();
  status(msg || 'Session ended.', '');
}
function exitSession(msg) { userEnded = true; endSession({ msg: msg || 'Session ended. Tap the mic or type to start again.', clear: true }); }

function stopTask() {
  if (!live) return;
  speaker.flush();
  stoppedUntil = Date.now() + 2500;
  taskActive = false;
  closeReview(false);
  page({ cmd: 'clear' }).catch(() => {});
  live.sendText('[The user pressed Stop. Cancel the current task right now: take no more actions, say "Stopped" and wait for new instructions.]');
  action('You stopped the task', true);
  status('Stopped. The session is still open: tell Swoop what to do next.', 'live');
}

// once a second while live: meter, silence pause, session limit
function tick() {
  if (!live) return;
  if (!paused) { sessionSec++; usage.sec++; if (usage.sec % 10 === 0) saveUsage(); }
  drawMeter();
  if (taskActive && Date.now() - lastToolAt > 120000) taskActive = false; // nothing for 2 min: treat as finished
  const ownTask = taskActive && cfg.where === 'own';      // keep listening while Swoop works in its own window
  const busy = !$('review').hidden || !$('recBar').hidden || speaker.speaking || ownTask;
  if (busy) lastActivity = Date.now();
  if (cfg.idle > 0 && !paused && Date.now() - lastActivity > cfg.idle * 1000) {
    userEnded = true;
    endSession({ msg: 'Paused to save cost: nothing happened for ' + cfg.idle + ' s. Talk or type to continue.' });
    return;
  }
  if (cfg.askAfter > 0 && !paused && sessionSec >= cfg.askAfter * 60 * (limitHits + 1)) {
    paused = true; speaker.flush();
    if (mic) mic.on = false;
    $('limitText').textContent = `This session has run ${Math.round(sessionSec / 60)} minutes. Keep going?`;
    $('limit').hidden = false;
    status('Paused: waiting for you to continue.', 'busy');
  }
}
$('limitGo').addEventListener('click', () => {
  limitHits++; paused = false; lastActivity = Date.now(); $('limit').hidden = true;
  if (mic) mic.on = true;
  status('Live', 'live');
});
$('limitEnd').addEventListener('click', () => exitSession());

// short sound cues so you know the mic opened or closed without looking
let cueCtx = null;
function chime(on) {
  if (!cfg.chime) return;
  try {
    cueCtx = cueCtx || new AudioContext();
    const t0 = cueCtx.currentTime + 0.01;
    (on ? [660, 990] : [880, 520]).forEach((f, i) => {
      const o = cueCtx.createOscillator(), g = cueCtx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + i * 0.09);
      g.gain.linearRampToValueAtTime(0.18, t0 + i * 0.09 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + i * 0.09 + 0.16);
      o.connect(g).connect(cueCtx.destination);
      o.start(t0 + i * 0.09); o.stop(t0 + i * 0.09 + 0.18);
    });
  } catch {}
}

async function startMic() {
  try {
    mic = new Mic(buf => { if (live && live.ready && !paused) live.sendAudio(buf); }, lv => {
      $('micBtn').style.setProperty('--lv', 1 + Math.min(0.5, lv * 2));
      if (lv > 0.06) lastActivity = Date.now();
    });
    await mic.start();
    $('micBtn').classList.add('on');
    chime(true);
  } catch (e) {
    mic = null;
    if (/NotAllowed|NotFound|Security/.test(e.name)) {
      add('msg err', 'Swoop needs microphone access. A tab will open to ask for it. Allow it, then tap the mic again.');
      chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
    } else add('msg err', 'Mic error: ' + e.message);
  }
}
async function toggleMic(fromShortcut) {
  speaker.ensure();
  if (mic) {
    mic.stop(); mic = null; chime(false); $('micBtn').classList.remove('on');
    if (live) status('Live · mic off (type, or press Ctrl+Shift+9 to talk)', 'live');
    if (!fromShortcut) $('input').focus();
    return;
  }
  lastActivity = Date.now();
  try { await connect(); } catch { return; }
  if (!mic) await startMic();
  if (fromShortcut && live) status('Listening (from your shortcut)…', 'live');
}

// ---------- reviews before risky clicks ----------
let reviewResolve = null, reviewTimer = null;
function review(text, hard) {
  return new Promise(res => {
    closeReview(false);
    reviewResolve = res;
    const ask = hard || cfg.review === 'ask';
    $('reviewText').textContent = text + (ask ? '' : ' Going ahead in 3 s…');
    $('reviewYes').textContent = ask ? 'Allow' : 'Do it now';
    $('reviewBar').hidden = ask;
    $('review').hidden = false;
    const bar = $('reviewBar').firstElementChild;
    bar.style.transition = 'none'; bar.style.transform = 'scaleX(1)';
    if (!ask) { requestAnimationFrame(() => { bar.style.transition = 'transform 3s linear'; bar.style.transform = 'scaleX(0)'; }); reviewTimer = setTimeout(() => closeReview(true), 3000); }
    else reviewTimer = setTimeout(() => closeReview(false), 60000);
  });
}
function closeReview(v) {
  clearTimeout(reviewTimer); $('review').hidden = true;
  if (reviewResolve) { const r = reviewResolve; reviewResolve = null; r(v); }
}
$('reviewYes').addEventListener('click', () => closeReview(true));
$('reviewNo').addEventListener('click', () => closeReview(false));

// ---------- tools ----------
async function yieldToUser() { while (Date.now() - lastUserActive < 1000) await sleep(200); }

async function runTool(name, a) {
  if (Date.now() < stoppedUntil) return { ok: false, error: 'Stopped by the user. Do nothing until they ask again.' };
  if (cfg.teach && ['click', 'type_text', 'select_option', 'press_key', 'dismiss_popups'].includes(name)) return { ok: false, error: 'Teach mode is on: do not act. point_at the element and explain instead.' };
  if (['click', 'type_text', 'select_option', 'press_key', 'scroll', 'dismiss_popups'].includes(name)) await yieldToUser();
  const t = ['task_done', 'wait', 'clear_pointers'].includes(name) ? null : await target();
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
      const hard = HARD.test(d.label), soft = !hard && SOFT.test(d.label);
      if (hard || soft) {
        const yes = await review(`Swoop wants to click “${d.label}”.`, hard);
        if (!yes) { action('Cancelled: ' + d.label, true); return { ok: false, error: 'The user cancelled this click. Do not retry; ask what they want.' }; }
      }
      const r = await page({ cmd: 'click', id: a.id });
      action('Clicked ' + (r.clicked ? '“' + r.clicked + '”' : '#' + a.id), !r.ok);
      taskLog.push('Click "' + (d.label || a.id) + '"');
      if (t) await afterAction(t.id);
      return r;
    }
    case 'type_text': {
      if (a.press_enter) {
        const d = await page({ cmd: 'describe', id: a.id });
        if (d.ok && d.inForm && SOFT.test(d.label + ' ' + a.text)) {
          if (!(await review(`Swoop wants to type in “${d.label}” and press Enter (this may send it).`, false))) return { ok: false, error: 'The user cancelled this.' };
        }
      }
      const r = await page({ cmd: 'type', id: a.id, text: a.text, clear: a.clear !== false, enter: !!a.press_enter });
      const s = String(a.text);
      action('Typed “' + s.slice(0, 40) + (s.length > 40 ? '…' : '') + '”', !r.ok);
      taskLog.push('Type "' + s.slice(0, 120) + '"');
      if (a.press_enter && t) await afterAction(t.id);
      return r;
    }
    case 'select_option': { const r = await page({ cmd: 'select', id: a.id, option: a.option }); action('Chose “' + a.option + '”', !r.ok); taskLog.push('Choose "' + a.option + '"'); return r; }
    case 'scroll': { const r = await page({ cmd: 'scroll', direction: a.direction, amount: a.amount }); action('Scrolled ' + a.direction, !r.ok); return r; }
    case 'press_key': { const r = await page({ cmd: 'key', key: a.key }); action('Pressed ' + a.key, !r.ok); if (t && a.key === 'Enter') await afterAction(t.id); return r; }
    case 'dismiss_popups': { const r = await page({ cmd: 'dismiss' }); action(r.ok ? 'Closed a popup (“' + r.closed + '”)' : 'No popup closed', !r.ok); return r; }
    case 'open_url': {
      if (!t) return { ok: false, error: 'No tab to work in.' };
      let url = String(a.url || '').trim();
      if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
      await chrome.tabs.update(t.id, { url });
      await waitComplete(t.id, 15000);
      await toTab(t.id, { cmd: 'settle', max: 3000 }).catch(() => {});
      glow(true);
      action('Opened ' + url.replace(/^https?:\/\//, ''));
      taskLog.push('Open ' + url);
      return { ok: true, url };
    }
    case 'go_back': { if (!t) return { ok: false }; await chrome.tabs.goBack(t.id).catch(() => {}); await afterAction(t.id); glow(true); action('Went back'); return { ok: true }; }
    case 'point_at': { const r = await page({ cmd: 'point', id: a.id, note: a.note, keep: !!a.keep_others }); action('Pointed' + (a.note ? ': ' + a.note : ''), !r.ok); return r; }
    case 'clear_pointers': return page({ cmd: 'clear' });
    case 'wait': { const s = Math.max(1, Math.min(10, Number(a.seconds) || 2)); await sleep(s * 1000); return { ok: true }; }
    case 'task_done': {
      taskActive = false;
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
    if (result && result.ok === false && !/cancelled|Stopped/.test(result.error || '')) action(c.name + ': ' + result.error, true);
    responses.push({ id: c.id, name: c.name, response: result });
    if (!live) return;
  }
  lastActivity = Date.now();
  live && live.sendToolResponses(responses);
}

// ---------- user input ----------
async function sendTask(text) {
  text = text.trim(); if (!text) return;
  if (!$('doneBar').hidden) { $('doneBar').hidden = true; taskLog = []; }
  userSaid(text);
  taskLog.push('User asked: ' + text);
  lastActivity = Date.now();
  try { await connect(); } catch { return; }
  history.push('User typed: ' + text);
  live.sendText(text);
}
$('composer').addEventListener('submit', e => { e.preventDefault(); const t = $('input').value; $('input').value = ''; autoGrow(); sendTask(t); });
$('input').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('composer').requestSubmit(); } });
function autoGrow() { const i = $('input'); i.style.height = 'auto'; i.style.height = Math.min(140, i.scrollHeight) + 'px'; }
$('input').addEventListener('input', autoGrow);

$('micBtn').addEventListener('click', () => toggleMic(false));
$('stopBtn').addEventListener('click', stopTask);
$('endBtn').addEventListener('click', () => exitSession());
$('muteBtn').addEventListener('click', () => {
  cfg.muted = !cfg.muted; speaker.muted = cfg.muted; if (cfg.muted) speaker.flush();
  $('muteBtn').textContent = cfg.muted ? '🔇' : '🔊'; saveCfg();
});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); toggleMic(false); }
  else if (e.key === 'Escape') {
    if (!$('review').hidden) closeReview(false);
    else if (!['recipes', 'settings', 'editor', 'help'].every(d => $(d).hidden)) closeDrawers();
    else if (live) stopTask();
  }
});

// restart a live session (mode / place changed) but keep the conversation
async function restart(msg) {
  const wasLive = !!live, micWasOn = !!mic;
  if (wasLive) { userEnded = true; endSession({ msg }); try { await connect(); if (micWasOn && !mic) await startMic(); } catch {} }
  else status(msg);
}
function setMode(teach) {
  if (cfg.teach === teach) return;
  cfg.teach = teach; saveCfg(); paintToggles();
  restart(teach ? 'Teach mode: Swoop points, you click.' : 'Do-it mode: Swoop guides or does it.');
}
function setWhere(where, quiet) {
  if (cfg.where === where) return;
  cfg.where = where; saveCfg(); paintToggles();
  if (where === 'here') { showPreview(false); }
  else if (work) showPreview(true);
  restart(where === 'own' ? 'Swoop will work in its own window.' : 'Swoop works in the tab you\'re looking at.');
  if (!quiet) lastActivity = Date.now();
}
function paintToggles() {
  $('modeDo').classList.toggle('on', !cfg.teach); $('modeTeach').classList.toggle('on', cfg.teach);
  $('whereHere').classList.toggle('on', cfg.where !== 'own'); $('whereOwn').classList.toggle('on', cfg.where === 'own');
  $('muteBtn').textContent = cfg.muted ? '🔇' : '🔊';
}
$('modeDo').addEventListener('click', () => setMode(false));
$('modeTeach').addEventListener('click', () => setMode(true));
$('whereHere').addEventListener('click', () => setWhere('here'));
$('whereOwn').addEventListener('click', () => setWhere('own'));

// messages from pages
chrome.runtime.onMessage.addListener((m, sender) => {
  if (!m || m.from !== 'page') return;
  if (m.type === 'exit' && live && sender.tab && sender.tab.id === glowTabId) exitSession('Session ended (Esc pressed twice).');
  if (m.type === 'userActive' && sender.tab && sender.tab.id === glowTabId) lastUserActive = Date.now(); // only Swoop's tab counts
  if (m.type === 'rec' && rec && sender.tab && sender.tab.id === rec.tabId) addRecStep(m.step);
});
// "This tab" mode follows the tab you switch to
chrome.tabs.onActivated.addListener(info => {
  if (info.windowId !== myWindowId || cfg.where === 'own') return;
  lastFrameSig = '';
  if (live) glow(true);
});
chrome.tabs.onUpdated.addListener((id, info, tab) => {
  if (info.status !== 'complete') return;
  if (live && id === glowTabId) toTab(id, { cmd: 'session', on: true, theme: cfg.theme }).catch(() => {});
  if (rec && id === rec.tabId) {
    toTab(id, { cmd: 'record', on: true }).catch(() => {});
    const u = (tab.url || '').replace(/[?#].*$/, '');
    if (u && u !== rec.lastUrl) { rec.lastUrl = u; addRecStep({ kind: 'nav', url: u }); }
  }
});

// ---------- Show me once (recording) ----------
let rec = null;
async function startRecording() {
  closeDrawers();
  const t = await target();
  if (!t || BLOCKED.test(t.url || '')) { add('msg err', 'Open a normal website first, then tap ● to record.'); return; }
  rec = { tabId: t.id, steps: [], lastUrl: (t.url || '').replace(/[?#].*$/, '') };
  addRecStep({ kind: 'open', url: t.url });
  await toTab(t.id, { cmd: 'record', on: true });
  $('recBar').hidden = false;
  status('Recording your steps…', 'busy');
}
function stepText(s) {
  switch (s.kind) {
    case 'open': return 'Open ' + s.url;
    case 'nav': return '(You should now be on ' + s.url.replace(/^https?:\/\//, '') + ')';
    case 'click': return 'Click “' + s.label + '”';
    case 'type': return s.secret ? 'Ask me to type the password in “' + s.label + '” myself' : 'Type “' + s.value + '” in “' + s.label + '”';
    case 'select': return 'Choose “' + s.value + '” in “' + s.label + '”';
    default: return '';
  }
}
function addRecStep(s) {
  if (!rec) return;
  const last = rec.steps[rec.steps.length - 1];
  if (last && s.kind === 'type' && last.kind === 'type' && last.label === s.label) rec.steps.pop();
  else if (last && s.kind === 'click' && last.kind === 'click' && last.label === s.label) return;
  else if (s.kind === 'nav' && last && last.kind === 'open') return;
  rec.steps.push(s);
  const ol = $('recSteps'); ol.innerHTML = '';
  for (const st of rec.steps) { const li = document.createElement('li'); li.textContent = stepText(st); ol.appendChild(li); }
  ol.scrollTop = ol.scrollHeight;
}
async function stopRecording(save) {
  if (!rec) return;
  const r = rec; rec = null;
  $('recBar').hidden = true; $('recSteps').innerHTML = '';
  toTab(r.tabId, { cmd: 'record', on: false }).catch(() => {});
  status(live ? 'Live' : 'Ready.', live ? 'live' : '');
  if (!save) return;
  const steps = 'Repeat these steps I showed you. Values in quotes are examples from when I recorded them: if they should be different this time, ask me (or use what I tell you). Stop for my review before anything is sent or published.\n'
    + r.steps.map((s, i) => (i + 1) + '. ' + stepText(s)).join('\n');
  editRecipe({ name: 'My recipe', steps }, 'Save your recorded recipe');
}
$('recBtn').addEventListener('click', () => rec ? stopRecording(true) : startRecording());
$('recFromDrawer').addEventListener('click', startRecording);
$('recStop').addEventListener('click', () => stopRecording(true));
$('recCancel').addEventListener('click', () => stopRecording(false));

// ---------- drawers ----------
const DRAWERS = ['recipes', 'settings', 'editor', 'help'];
function openDrawer(id) { DRAWERS.forEach(d => $(d).hidden = d !== id); if (id === 'settings') fillSettings(); if (id === 'recipes') renderRecipes(); }
function closeDrawers() { DRAWERS.forEach(d => $(d).hidden = true); }
document.querySelectorAll('.drawer .close').forEach(b => b.addEventListener('click', closeDrawers));
$('settingsBtn').addEventListener('click', () => openDrawer('settings'));
$('recipesBtn').addEventListener('click', () => openDrawer('recipes'));
$('helpBtn').addEventListener('click', () => openDrawer('help'));
$('helpLink').addEventListener('click', e => { e.preventDefault(); openDrawer('help'); });
$('editorClose').addEventListener('click', () => openDrawer('recipes'));

const FIELDS = ['apiKey', 'model', 'voice', 'custom', 'where', 'speed', 'theme', 'review', 'idle', 'askAfter', 'rate'];
function fillSettings() {
  for (const f of FIELDS) $(f).value = cfg[f] ?? '';
  $('showTags').checked = cfg.showTags; $('autoMic').checked = cfg.autoMic; $('chime').checked = cfg.chime;
  $('ver').textContent = chrome.runtime.getManifest().version;
}
$('saveSettings').addEventListener('click', () => {
  const before = JSON.stringify([cfg.apiKey, cfg.model, cfg.voice, cfg.custom, cfg.where]);
  for (const f of FIELDS) cfg[f] = $(f).value.trim();
  cfg.model = cfg.model || DEFAULTS.model;
  cfg.idle = +cfg.idle; cfg.askAfter = +cfg.askAfter;
  cfg.showTags = $('showTags').checked; cfg.autoMic = $('autoMic').checked; cfg.chime = $('chime').checked;
  saveCfg(); closeDrawers(); paintToggles(); drawMeter();
  if (live) glow(true);
  if (JSON.stringify([cfg.apiKey, cfg.model, cfg.voice, cfg.custom, cfg.where]) !== before) restart('Settings saved.');
  else status(live ? 'Settings saved.' : 'Settings saved. Ready.', live ? 'live' : '');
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
    const edit = document.createElement('button'); edit.className = 'icon small'; edit.textContent = '✎'; edit.title = r.builtin ? 'Make my own copy' : 'Edit';
    edit.onclick = () => editRecipe(r);
    li.appendChild(edit);
    ul.appendChild(li);
  }
}
let editing = null;
function editRecipe(r, title) {
  editing = r && r.id && !r.builtin ? r : null;
  $('editorTitle').textContent = title || (editing ? 'Edit recipe' : r && r.builtin ? 'Copy of a built-in recipe' : 'New recipe');
  $('recName').value = r ? (r.builtin ? r.name + ' (my version)' : r.name) : '';
  $('recText').value = r ? r.steps : '';
  $('recDelete').hidden = !editing;
  openDrawer('editor');
}
$('newRecipe').addEventListener('click', () => editRecipe(null));
$('recSave').addEventListener('click', async () => {
  const name = $('recName').value.trim(), steps = $('recText').value.trim();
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
function runRecipe(r) { closeDrawers(); sendTask(`Run my recipe "${r.name}". Steps:\n${r.steps}`); }
$('saveRecipe').addEventListener('click', () => {
  const steps = 'Repeat this task the way it was done last time, adapting to what is on screen. Stop for my review before anything is sent or published.\n'
    + taskLog.slice(-40).map((s, i) => (i + 1) + '. ' + s).join('\n');
  $('doneBar').hidden = true;
  editRecipe({ name: $('doneText').textContent.slice(0, 60), steps }, 'Save as recipe');
  taskLog = [];
});

// link to the background, which relays the global talk shortcut
let port = null;
function linkBackground() {
  port = chrome.runtime.connect({ name: 'panel' });
  port.onMessage.addListener(m => { if (m && m.type === 'toggleMic') toggleMic(true); });
  port.onDisconnect.addListener(() => setTimeout(linkBackground, 200)); // the service worker restarted
  if (myWindowId) port.postMessage({ windowId: myWindowId });
}

// test hook: lets automated tests point the panel at another window
window.__swoopSetWindow = id => { myWindowId = id; };

// ---------- start ----------
(async () => {
  myWindowId = (await chrome.windows.getCurrent()).id;
  await load();
  linkBackground();
  paintToggles(); drawMeter();
  if (!cfg.apiKey) status('First, add your Gemini API key in Settings ⚙', 'err');
})();
