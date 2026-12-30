/* Automatic lens corrections. The calibration data is the open Lensfun database; it loads the first time it is needed. */
let db, wait;
export const ready = () => !!db;
export const load = () => wait ||= import('../../lumaroom/vendor/lensfun/lenses.js?v=202612302005').then(m => db = m.default).catch(e => { wait = null; throw e; });
export const all = () => db.lenses;
const low = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const MAKER = /\b(nikon|canon|sony|carl zeiss|zeiss|sigma|tamron|tokina|samyang|rokinon|pentax|smc|olympus|om system|panasonic|lumix|fujifilm|fujinon|leica|voigtlander|corporation|imaging corp\.?|ltd|co\.?)\b/g;
/* "FE 24-70mm F4 ZA OSS" → focal range, widest aperture, remaining words */
function read(name) {
  const s = low(name).replace(/ƒ/g, 'f').replace(/(\d),(\d)/g, '$1.$2'); let foc = null, ap = null; const m = /(\d+(?:\.\d+)?)\s*(?:-\s*(\d+(?:\.\d+)?))?\s*mm/.exec(s); if (m) foc = [+m[1], +(m[2] || m[1])];
  const a = /(?:f\s*\/?\s*|1:|\bt)(\d+(?:\.\d+)?)(?:\s*-\s*(?:f\/?)?(\d+(?:\.\d+)?))?/.exec(s.replace(/\bfe\b/g, '')); if (a) ap = [+a[1], +(a[2] || a[1])];
  if (!foc) { const z = /\b(\d(?:\.\d+)?)\/(\d{2,3})\b/.exec(s); if (z) { ap = [+z[1], +z[1]]; foc = [+z[2], +z[2]]; } }
  const words = new Set(s.replace(/\d+(\.\d+)?\s*(-\s*\d+(\.\d+)?)?\s*mm/, ' ').replace(/(f\s*\/?\s*|1:)\d+(\.\d+)?(\s*-\s*(f\/?)?\d+(\.\d+)?)?/, ' ').replace(MAKER, ' ').replace(/\b(is|os|vc|vr|oss)\b/g, ' $1 ').split(/[^a-z0-9*]+/).filter(w => w && w !== 'f' && w !== 'mm')); return { foc, ap, words };
}
const near = (a, b) => a && b && Math.abs(a[0] - b[0]) <= .021 * b[0] + .05 && Math.abs(a[1] - b[1]) <= .021 * b[1] + .05;
export function camera(x) {
  const model = low(x?.model), make = low(x?.make).split(/\s/)[0]; if (!model) return null; const strip = s => low(s).replace(make, '').replace(/[^a-z0-9]/g, ''), k = strip(model); return db.cams.find(c => strip(c[1]) === k && low(c[0]).startsWith(make.slice(0, 4))) || db.cams.find(c => strip(c[1]) === k) || null;
}
/* the lens in the database that belongs to this photo, or null when it isn't sure */
export function match(x) {
  const cam = camera(x); if (!cam && !x?.lens) return null; const fits = cam && new Set([cam[2], ...(db.mounts[cam[2]] || [])]);
  if (!x?.lens) { const own = db.lenses.filter(l => l[2].length === 1 && l[2][0] === cam?.[2]); return /^[a-z]/.test(cam?.[2] || '') && own.length === 1 ? own[0] : null; }   // compact cameras: one fixed lens
  const q = read(x.lens); let best = null, bs = 0; for (const l of db.lenses) { const r = l.r ||= read(l[1]); let s = 0; if (low(l[1]) === low(x.lens)) s = 100; else { if (!near(q.foc, r.foc)) continue; s = 10; if (q.ap && r.ap) { if (Math.abs(q.ap[0] - r.ap[0]) > .11) continue; s += 6 - Math.min(3, Math.abs(q.ap[1] - r.ap[1]) * 2); } let hit = 0; for (const w of q.words) if (r.words.has(w)) hit++; const miss = q.words.size + r.words.size - 2 * hit; s += hit * 1.6 - (q.words.size ? miss * .7 : 0); const mk = low(l[0]).split(' ')[0]; if (low(x.lens).includes(mk)) s += 2; else if (low(x?.make).startsWith(mk)) s += q.words.size ? 1 : 6; }
    if (cam) { if (l[2].some(m => m === cam[2])) s += 5; else if (l[2].some(m => fits.has(m))) s += 1; else s -= 8; s -= Math.abs(l[3] - cam[3]) * 1.5; if (l[3] > cam[3] * 1.04) s -= 3; } if (s > bs) { bs = s; best = l; } }
  return bs >= 13 ? best : null;
}
const mix = (a, b, t) => a.map((v, i) => v + ((b[i] ?? 0) - v) * t);
function atFocal(rows, f) { if (!rows.length) return null; const R = [...rows].sort((a, b) => a[0] - b[0]); if (f <= R[0][0]) return R[0].slice(1); for (let i = 1; i < R.length; i++) if (f <= R[i][0]) { const n = Math.max(R[i].length, R[i - 1].length), pad = r => [...r, ...Array(n - r.length).fill(0)]; return mix(pad(R[i - 1]), pad(R[i]), (f - R[i - 1][0]) / (R[i][0] - R[i - 1][0] || 1)).slice(1); } return R.at(-1).slice(1); }
/* numbers for one photo, on the plane the engine uses (long half-side = 1) */
export function resolve(l, x, w, h, crop) {
  const f = x?.focal || (l[5][0] || l[7][0] || l[6][0] || [50])[0], cc = crop || camera(x)?.[3] || l[3], hd = Math.hypot(w, h) / Math.max(w, h), rel = l[3] / cc, k = rel / hd * Math.sqrt(1 + l[4] * l[4]), kv = rel / hd, out = { n: l[1].toLowerCase().startsWith(l[0].toLowerCase()) ? l[1] : `${l[0]} ${l[1]}` };
  const r6 = v => +v.toPrecision(7), d = atFocal(l[5], f); if (d) out.q = [0, 1, 2, 3, 4].map(i => r6((d[i] || 0) * k ** i));
  const t = atFocal(l[7], f); if (t) out.t = [t[0], t[1] * k, t[2] * k * k, t[3], t[4] * k, t[5] * k * k].map(r6);
  if (l[6].length) { const by = new Map(), A = Math.log2(x?.aperture || 5.6); for (const v of l[6]) (by.get(v[0]) || by.set(v[0], []).get(v[0])).push([Math.log2(v[1]), ...v.slice(2)]); const g = atFocal([...by].map(([F, rows]) => [F, ...atFocal(rows, A)]), f); out.g = [g[0] * kv ** 2, g[1] * kv ** 4, g[2] * kv ** 6].map(r6); }
  return out;
}
