/* Tools that work on the photo itself: healing, brush, linear and radial gradients, upright guides.
   Everything is stored in positions of the original photo, so it stays put when you crop, turn or correct perspective. */
import { mapper, LOCAL } from './gl.js?v=202612311851';
const r4 = x => Math.round(x * 1e4) / 1e4, NS = 'http://www.w3.org/2000/svg';
export function tools(X) {
  const { S, svg, cv } = X; let drag = null, hover = null; const px = new Map();
  const k = () => X.dpr(), E = () => X.E(), P = () => X.cur();
  const M = () => mapper(P(), E());
  const geom = () => { const z = X.last(); return { x0: (cv.width / 2 - z.cx * z.w) / k(), y0: (cv.height / 2 - z.cy * z.h) / k(), w: z.w / k(), h: z.h / k() }; };
  const scr = (m, g, u, v) => { const q = m.from(u, v); return [g.x0 + q[0] * g.w, g.y0 + q[1] * g.h]; };
  const src = ev => { const b = svg.getBoundingClientRect(), g = geom(), q = M().to((ev.clientX - b.left - g.x0) / g.w, (ev.clientY - b.top - g.y0) / g.h); return [r4(q[0]), r4(q[1])]; };
  const iso = () => { const p = P(), L = Math.max(p.w, p.h); return [p.w / L, p.h / L]; };
  const mask = () => E().masks.find(m => m.id === S.mask), spot = () => E().heal.find(h => h.i === S.spot);
  const el = (n, a, h) => { const e = document.createElementNS(NS, n); for (const q in a) e.setAttribute(q, a[q]); if (h !== undefined) e.dataset.h = h; svg.append(e); return e; };
  const poly = (m, g, c, rx, ry, rot, h, cl) => { const i = iso(), pts = []; for (let j = 0; j < 44; j++) { const t = j / 44 * 6.28319, x = Math.cos(t) * rx, y = Math.sin(t) * ry; pts.push(scr(m, g, c[0] + (x * Math.cos(rot) - y * Math.sin(rot)) / i[0], c[1] + (x * Math.sin(rot) + y * Math.cos(rot)) / i[1]).map(v => v.toFixed(1)).join()); } return el('polygon', { points: pts.join(' '), class: cl }, h); };
  const dot = (q, h, cl = 'hd') => { el('circle', { cx: q[0], cy: q[1], r: 17, class: 'hit' }, h); return el('circle', { cx: q[0], cy: q[1], r: 6, class: cl, 'pointer-events': 'none' }); };
  const line = (a, b, cl, h) => el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: cl }, h);
  function draw() {
    svg.replaceChildren(); svg.toggleAttribute('hidden', !S.tool || !X.last() || S.crop); if (!S.tool || !X.last() || S.crop) return; svg.dataset.t = S.tool; const m = M(), g = geom(), e = E(), i = iso();
    if (S.tool === 'heal' && !S.nopins) e.heal.forEach(h => { const on = h.i === S.spot, C = [h.p[0], h.p[1]]; const shape = (dx, dy, id, cl) => { if (h.p.length === 2) return poly(m, g, [C[0] + dx, C[1] + dy], h.r, h.r, 0, id, cl); const q = []; for (let j = 0; j < h.p.length; j += 2) q.push(scr(m, g, h.p[j] + dx, h.p[j + 1] + dy).join()); const s0 = scr(m, g, C[0], C[1]), s1 = scr(m, g, C[0] + h.r / i[0], C[1]); return el('polyline', { points: q.join(' '), class: cl + ' fat', style: `stroke-width:${Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) * 2}px` }, id); };
      if (on) { line(scr(m, g, ...C), scr(m, g, C[0] + h.o[0], C[1] + h.o[1]), 'ln thin'); shape(h.o[0], h.o[1], 's:' + h.i, 'ring from'); } shape(0, 0, 'd:' + h.i, 'ring' + (on ? ' on' : '')); });
    if (['brush', 'lin', 'rad'].includes(S.tool) && !S.nopins) e.masks.forEach(q => { const on = q.id === S.mask, c = q.t === 'brush' ? q.st[0] && [q.st[0].p[0], q.st[0].p[1]] : q.t === 'lin' ? [(q.g[0] + q.g[2]) / 2, (q.g[1] + q.g[3]) / 2] : [q.g[0], q.g[1]]; if (!c) return;
      if (on && q.t === 'lin') { const a = [q.g[0], q.g[1]], b = [q.g[2], q.g[3]], dx = (b[0] - a[0]) * i[0], dy = (b[1] - a[1]) * i[1], n = Math.hypot(dx, dy) || 1, L = 2.2, o = [-dy / n * L / i[0], dx / n * L / i[1]]; for (const [t, cl] of [[0, ''], [.5, ' thin'], [1, '']]) { const z = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u = o.map(v => v * .35); line(scr(m, g, z[0] - u[0], z[1] - u[1]), scr(m, g, z[0] + u[0], z[1] + u[1]), 'ln' + cl); } dot(scr(m, g, ...a), 'la'); dot(scr(m, g, ...b), 'lb'); }
      if (on && q.t === 'rad') { poly(m, g, c, q.g[2], q.g[3], q.r || 0, undefined, 'ring on nofill'); const co = Math.cos(q.r || 0), si = Math.sin(q.r || 0); [[1, 0, 'rx'], [-1, 0, 'rx'], [0, 1, 'ry'], [0, -1, 'ry']].forEach(([x, y, h]) => dot(scr(m, g, c[0] + (x * q.g[2] * co - y * q.g[3] * si) / i[0], c[1] + (x * q.g[2] * si + y * q.g[3] * co) / i[1]), h)); const R = q.g[2] * 1.25; dot(scr(m, g, c[0] + R * co / i[0], c[1] + R * si / i[1]), 'rr', 'hd rot'); }
      dot(scr(m, g, ...c), 'm:' + q.id, 'pin' + (on ? ' on' : '')); });
    if (S.tool === 'guide') e.up.g.forEach((q, n) => { const a = scr(m, g, q[0], q[1]), b = scr(m, g, q[2], q[3]); line(a, b, 'ln guide'); dot(a, `g:${n}:0`); dot(b, `g:${n}:2`); });
    if (drag?.guide) line(drag.guide[0], drag.guide[1], 'ln guide');
    if (hover && (S.tool === 'heal' || S.tool === 'brush') && !drag?.h) { const o = S.tool === 'heal' ? S.hb : S.br, q = m.to((hover[0] - g.x0) / g.w, (hover[1] - g.y0) / g.h); if (q[0] < 5) poly(m, g, q, o.size / 1000, o.size / 1000, 0, undefined, 'cur' + (S.tool === 'brush' && o.erase ? ' er' : '')); }
  }
  /* where to copy from: nearby areas whose rim matches the spot's rim and that are calm inside */
  async function pick(h) {
    const p = P(); let I = px.get(p.src); if (!I) { px.clear(); I = await X.pixels(p); px.set(p.src, I); } const { w, h: H, d } = I, L = Math.max(w, H), R = h.r * L, at = (x, y) => { x = Math.round(x); y = Math.round(y); return x < 0 || y < 0 || x >= w || y >= H ? -1 : (y * w + x) * 4; };
    const pts = []; for (let j = 0; j < h.p.length; j += 2) pts.push([h.p[j] * w, h.p[j + 1] * H]); const step = Math.max(1, Math.ceil(pts.length / 8)), rim = [], ins = []; pts.forEach((q, j) => { if (j % step) return; for (let a = 0; a < 16; a++) { const t = a / 16 * 6.283, x = q[0] + Math.cos(t) * R * 1.2, y = q[1] + Math.sin(t) * R * 1.2; if (pts.every(z => Math.hypot(z[0] - x, z[1] - y) > R * 1.1)) rim.push([x, y]); if (a % 2) ins.push([q[0] + Math.cos(t) * R * .55, q[1] + Math.sin(t) * R * .55]); } });
    let best = 1e18, o = h.o; const span = Math.max(...pts.map(q => Math.hypot(q[0] - pts[0][0], q[1] - pts[0][1]))); const mean = [0, 0, 0]; for (const q of rim) { const j = at(...q); if (j >= 0) for (let c = 0; c < 3; c++) mean[c] += d[j + c] / rim.length; }
    for (const f of [2.3, 3, 4, 5.5, 7.5]) for (let a = 0; a < 24; a++) { const t = a / 24 * 6.283, dx = Math.cos(t) * (R * f + span * .5), dy = Math.sin(t) * (R * f + span * .5); let s = 0, n = 0, ok = true; for (const q of rim) { const j = at(...q), z = at(q[0] + dx, q[1] + dy); if (z < 0) { ok = false; break; } if (j < 0) continue; for (let c = 0; c < 3; c++) s += (d[j + c] - d[z + c]) ** 2; n++; } if (!ok || !n) continue; s /= n; let v = 0; for (const q of ins) { const z = at(q[0] + dx, q[1] + dy); if (z < 0) { ok = false; break; } for (let c = 0; c < 3; c++) v += (d[z + c] - mean[c]) ** 2; } if (!ok) continue; s += v / ins.length * .8 + f * 6; if (pts.some(q => pts.some(z => Math.hypot(q[0] + dx - z[0], q[1] + dy - z[1]) < R * 1.9))) s += 1e6; if (s < best) { best = s; o = [r4(dx / w), r4(dy / H)]; } }
    h.o = o;
  }
  svg.addEventListener('pointerdown', ev => {
    if (ev.button || drag) return; ev.preventDefault(); svg.setPointerCapture(ev.pointerId); const e = E(), h = ev.target.dataset?.h, q = src(ev), t = S.tool; drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, q, h }; hover = null;
    if (h) { const [a, b, c] = h.split(':'); if (a === 'm') { if (S.mask !== b) { S.mask = b; const m = mask(); S.tool = m.t; S.ov = false; X.panel(); } drag.o = JSON.parse(JSON.stringify(mask().g || mask().st)); } if (a === 'd' || a === 's') { S.spot = +b; drag.o = [...spot().o]; drag.p = [...spot().p]; X.panel(); } if (a === 'g') { drag.n = +b; drag.c = +c; } draw(); return; }
    if (q[0] > 5) { drag = null; return; }
    if (t === 'heal') { if (e.heal.length > 199) { drag = null; return X.toast('200 spots is the limit for one photo.'); } drag.hp = [q[0], q[1]]; }
    if (t === 'brush') { let m = mask(); if (!m || m.t !== 'brush') { m = X.addMask('brush'); m.st = []; } const b = S.br; drag.st = { i: Math.floor(Math.random() * 1e9), s: b.size / 1000, f: b.feather, l: b.flow, e: b.erase || ev.altKey ? 1 : 0, p: [q[0], q[1]] }; m.st.push(drag.st); if (S.ov !== false) S.ov = true; X.live(); }
    if (t === 'lin' || t === 'rad') drag.make = true;
    if (t === 'guide') { if (e.up.g.length > 3) { drag = null; return X.toast('Four guides is the limit. Remove one first.'); } drag.guide = [[ev.offsetX, ev.offsetY], [ev.offsetX, ev.offsetY]]; const b = svg.getBoundingClientRect(); drag.guide = [[ev.clientX - b.left, ev.clientY - b.top], [ev.clientX - b.left, ev.clientY - b.top]]; }
  });
  svg.addEventListener('pointermove', ev => {
    const b = svg.getBoundingClientRect(), at = [ev.clientX - b.left, ev.clientY - b.top]; if (!drag) { if (ev.pointerType !== 'touch') { hover = at; draw(); } return; } if (ev.pointerId !== drag.id) return; const q = src(ev), e = E(), i = iso(), dx = q[0] - drag.q[0], dy = q[1] - drag.q[1]; if (q[0] > 5) return; drag.moved ||= Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > 4;
    if (drag.h) { if (!drag.moved) return; const [a, , ] = drag.h.split(':'), m = mask(), L = (x, y) => Math.hypot((x - m.g[0]) * i[0], (y - m.g[1]) * i[1]);
      if (a === 'm') { if (m.t === 'lin') m.g = [drag.o[0] + dx, drag.o[1] + dy, drag.o[2] + dx, drag.o[3] + dy].map(r4); else if (m.t === 'rad') m.g = [r4(drag.o[0] + dx), r4(drag.o[1] + dy), drag.o[2], drag.o[3]]; else { m.st = drag.o.map(s => ({ ...s, i: s.i, p: s.p.map((v, n) => r4(v + (n % 2 ? dy : dx))) })); X.dropBrush(m.id); } }
      if (a === 'la') { m.g[0] = q[0]; m.g[1] = q[1]; } if (a === 'lb') { m.g[2] = q[0]; m.g[3] = q[1]; } if (a === 'rx') m.g[2] = r4(Math.max(.008, L(...q))); if (a === 'ry') m.g[3] = r4(Math.max(.008, L(...q))); if (a === 'rr') m.r = r4(Math.atan2((q[1] - m.g[1]) * i[1], (q[0] - m.g[0]) * i[0]));
      if (a === 's') spot().o = [r4(drag.o[0] + dx), r4(drag.o[1] + dy)]; if (a === 'd') { const s = spot(); s.p = drag.p.map((v, n) => r4(v + (n % 2 ? dy : dx))); }
      if (a === 'g') { const g = e.up.g[drag.n]; g[drag.c] = q[0]; g[drag.c + 1] = q[1]; draw(); return; } X.live(); return; }
    if (drag.hp) { const n = drag.hp.length, d = Math.hypot((q[0] - drag.hp[n - 2]) * i[0], (q[1] - drag.hp[n - 1]) * i[1]); if (d > S.hb.size / 1000 * .5 && n < 400) drag.hp.push(...q); hover = at; draw(); const m = M(), g = geom(), z = []; for (let j = 0; j < drag.hp.length; j += 2) z.push(scr(m, g, drag.hp[j], drag.hp[j + 1]).join()); const s0 = scr(m, g, .5, .5), s1 = scr(m, g, .5 + S.hb.size / 1000 / i[0], .5); el('polyline', { points: z.join(' '), class: 'ring on fat', style: `stroke-width:${Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) * 2}px` }); return; }
    if (drag.st) { for (const c of ev.getCoalescedEvents?.() || [ev]) { const z = src(c), p = drag.st.p, n = p.length; if (ev.shiftKey) { drag.ax ??= Math.abs(dx * i[0]) > Math.abs(dy * i[1]) ? 1 : 0; z[drag.ax] = p[drag.ax]; } if (z[0] < 5 && Math.hypot((z[0] - p[n - 2]) * i[0], (z[1] - p[n - 1]) * i[1]) > Math.max(.0012, drag.st.s * .12)) p.push(...z); } hover = at; X.paint(); return; }
    if (drag.make && drag.moved) { let m = drag.m; if (!m) { m = drag.m = X.addMask(S.tool); S.ov = true; } if (S.tool === 'lin') { let e1 = q; if (ev.shiftKey) { const ax = Math.abs(dx * i[0]) > Math.abs(dy * i[1]); e1 = ax ? [q[0], drag.q[1]] : [drag.q[0], q[1]]; } m.g = [...drag.q, ...e1]; } else { const a = Math.max(.008, Math.abs(dx) * i[0]), b2 = Math.max(.008, Math.abs(dy) * i[1]); m.g = [...drag.q, r4(ev.shiftKey ? Math.max(a, b2) : a), r4(ev.shiftKey ? Math.max(a, b2) : b2)]; } X.live(); }
    if (drag.guide) { drag.guide[1] = at; draw(); }
  });
  const end = async ev => {
    if (!drag || ev.pointerId !== drag.id) return; const d = drag; drag = null; const e = E(), p = P();
    if (d.h) { if (d.moved) { const a = d.h.split(':')[0]; if (a === 'g') await X.guides(); else X.commit(a === 's' || a === 'd' ? 'Healing' : 'Selective edit'); } X.live(); return; }
    if (d.hp) { const o = S.hb, h = { i: Math.floor(Math.random() * 1e9), m: o.mode, r: o.size / 1000, f: o.feather, a: o.opacity, p: d.hp, o: [r4(o.size / 1000 * 2.6 / iso()[0] * (d.hp[0] > .8 ? -1 : 1)), 0] }; await pick(h).catch(console.warn); if (P() !== p) return; E().heal.push(h); S.spot = h.i; X.commit(o.mode === 'clone' ? 'Clone' : 'Heal'); X.panel(); X.live(); return; }
    if (d.st) { X.commit(d.st.e ? 'Erase brush' : 'Brush'); X.panel(); X.live(); return; }
    if (d.m) { X.commit(d.m.t === 'lin' ? 'Linear gradient' : 'Radial gradient'); X.panel(); X.live(); return; } if (d.make) { S.mask = null; X.panel(); X.live(); return; }
    if (d.guide) { const [a, b] = d.guide, m = M(), g = geom(), z = q => m.to((q[0] - g.x0) / g.w, (q[1] - g.y0) / g.h).map(r4); if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 24) { const A = z(a), B = z(b); if (A[0] < 5 && B[0] < 5) { e.up.g.push([...A, ...B]); await X.guides(); } } X.live(); }
  };
  svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end); svg.addEventListener('pointerleave', () => { if (!drag) { hover = null; draw(); } });
  return { draw, busy: () => !!drag };
}
export const newMask = (t, id) => ({ id, t, on: 1, inv: 0, a: { ...LOCAL }, ...(t === 'lin' ? { g: [0, 0, 0, 1] } : t === 'rad' ? { g: [.5, .5, .2, .2], r: 0, f: 50 } : { st: [] }) });
