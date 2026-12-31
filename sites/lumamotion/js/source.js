// Source monitor: look through one file, mark the part you want, then insert or overwrite it on the timeline.
import { S, emit, saveSoon, fmt, clamp } from './core.js?v=202612311851';
import { files } from './media.js?v=202612311851';

const $ = id => document.getElementById(id); let m = null, el = null, t = 0, raf = 0;
export const current = () => m; export const timed = () => m && m.kind !== 'image';
const dur = () => m ? (m.kind === 'image' ? 5 : m.dur) : 0, fr = () => 1 / S.p.fps;
export const range = x => { const d = x.kind === 'image' ? 5 : x.dur, a = clamp(x.mi ?? 0, 0, d), b = clamp(x.mo ?? d, 0, d); return b - a > 0.01 ? [a, b] : [0, d]; };
export function load(x) {
  if (m === x) return; clear(false); m = x; const f = files[x.id], v = $('sview'); v.innerHTML = ''; if (!f) { v.innerHTML = '<p class="hint">This file is missing</p>'; m = null; draw(); return; }
  if (x.kind === 'image') { el = new Image(); el.src = f.url; } else { el = document.createElement(x.kind === 'audio' ? 'audio' : 'video'); el.src = f.url; el.preload = 'auto'; el.playsInline = true; el.onplay = el.onpause = () => { emit('srcplay', !el.paused); tick(); }; el.onseeked = draw; if (x.kind === 'audio') v.innerHTML = '<canvas id="swave"></canvas>'; }
  if (x.kind !== 'audio') { el.draggable = true; el.className = 'smedia'; v.append(el); } else $('swave').draggable = true;
  t = x.mi ?? 0; if (el.play) el.currentTime = t; draw(); emit('source', x);
}
export function clear(redraw = true) { if (el?.pause) { el.pause(); el.removeAttribute('src'); el.load(); } el = null; m = null; t = 0; if (redraw) { $('sview').innerHTML = '<p class="hint">Double-click a file in Project to preview it here</p>'; draw(); emit('source', null); } }
function tick() { cancelAnimationFrame(raf); if (el && !el.paused) { draw(); raf = requestAnimationFrame(tick); } else draw(); }
export const time = () => t;
export const playing = () => !!el && el.paused === false;
export function seek(x) { if (!m || m.kind === 'image') return; t = clamp(x, 0, dur()); el.currentTime = t; draw(); }
export const pause = () => { if (playing()) el.pause(); };
export function draw() {
  if (playing()) t = el.currentTime; const d = dur() || 1, [a, b] = m ? range(m) : [0, 0]; $('srcName').textContent = m ? m.name : 'no clip'; $('stc').textContent = fmt(t); $('stcAll').textContent = fmt(m ? b - a : 0);
  const s = $('sscrub'); s.children[0].style.cssText = m ? `left:${a / d * 100}%;width:${(b - a) / d * 100}%` : 'width:0'; s.children[1].style.left = (m ? t / d * 100 : 0) + '%';
  document.querySelectorAll('[data-src]').forEach(x => x.disabled = !m || (m.kind === 'image' && !['insert', 'over'].includes(x.dataset.src)));
  const w = $('swave'); if (w && m) { const p = files[m.id]?.peaks, W = w.width = w.clientWidth || 300, H = w.height = w.clientHeight || 120, g = w.getContext('2d'); if (p) { g.fillStyle = '#5cc48d'; for (let x = 0; x < W; x++) { const i = Math.floor(x / W * p.length), n = Math.max(1, Math.ceil(p.length / W)); let q = 0; for (let j = i; j < i + n; j++) if (p[j] > q) q = p[j]; const h = Math.sqrt(q / 255) * H * .9; g.fillRect(x, (H - h) / 2, 1, Math.max(1, h)); } } g.fillStyle = '#ff8a68'; g.fillRect(t / d * W, 0, 1.5, H); }
}
export const DO = {
  play: () => { if (!el?.play) return; if (el.paused) { emit('srcwill'); if (t >= dur() - .05) seek(m.mi ?? 0); el.play().catch(() => { }); } else el.pause(); },
  in: () => { if (!timed()) return; m.mi = t; if (m.mo != null && m.mo <= t) delete m.mo; saveSoon(); draw(); }, out: () => { if (!timed()) return; m.mo = Math.min(dur(), t + fr()); if (m.mi != null && m.mi >= m.mo) delete m.mi; saveSoon(); draw(); },
  goin: () => m && seek(range(m)[0]), goout: () => m && seek(range(m)[1] - fr()), back: () => { pause(); seek(t - fr()); }, fwd: () => { pause(); seek(t + fr()); },
  clear: () => { if (m) { delete m.mi; delete m.mo; saveSoon(); draw(); } },
};
let hold = false; const at = e => { const b = $('sscrub').getBoundingClientRect(); seek((e.clientX - b.left) / b.width * dur()); };
$('sscrub').onpointerdown = e => { if (!m) return; hold = true; $('sscrub').setPointerCapture(e.pointerId); pause(); at(e); }; $('sscrub').onpointermove = e => hold && at(e); $('sscrub').onpointerup = $('sscrub').onpointercancel = () => hold = false;
new ResizeObserver(draw).observe($('sview'));
