/* EXIF reading (JPEG, WebP, PNG and TIFF-based camera RAW), the JPEG preview inside RAW files, and EXIF writing for exports. */
const SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
const td = new TextDecoder();
function tiff(u8, base) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const le = dv.getUint16(base) === 0x4949; if (!le && dv.getUint16(base) !== 0x4d4d) return null;
  const u16 = o => dv.getUint16(o, le), u32 = o => dv.getUint32(o, le);
  const val = (type, n, o) => {
    if (type === 2) return td.decode(u8.subarray(o, o + n)).replace(/\0[\s\S]*$/, '').trim();
    const one = i => type === 3 ? u16(o + i * 2) : type === 4 ? u32(o + i * 4) : type === 5 ? u32(o + i * 8) / (u32(o + i * 8 + 4) || 1) : type === 10 ? dv.getInt32(o + i * 8, le) / (dv.getInt32(o + i * 8 + 4, le) || 1) : type === 11 ? dv.getFloat32(o + i * 4, le) : type === 12 ? dv.getFloat64(o + i * 8, le) : u8[o + i];
    return n === 1 ? one(0) : Array.from({ length: Math.min(n, 8) }, (_, i) => one(i));
  };
  const ifd = off => {
    const t = {}; let o = base + off; const n = u16(o); if (n > 500) return t; o += 2;
    for (let i = 0; i < n; i++, o += 12) {
      try { const type = u16(o + 2), c = u32(o + 4), len = (SIZE[type] || 1) * c; t[u16(o)] = val(type, c, len > 4 ? base + u32(o + 8) : o + 8); } catch { /* damaged tag */ }
    }
    return t;
  };
  try {
    const a = ifd(u32(base + 4)), e = typeof a[0x8769] === 'number' ? ifd(a[0x8769]) : {}, g = typeof a[0x8825] === 'number' ? ifd(a[0x8825]) : {};
    const s = v => typeof v === 'string' && v ? v : undefined, num = v => Array.isArray(v) ? v[0] : typeof v === 'number' && isFinite(v) ? v : undefined;
    const deg = (v, r) => Array.isArray(v) && v.length >= 3 ? +((v[0] + v[1] / 60 + v[2] / 3600) * (/[SW]/.test(r) ? -1 : 1)).toFixed(6) : undefined;
    const d = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(e[0x9003] || a[0x132] || '');
    const make = s(a[0x10f]), model = s(a[0x110]);
    const out = { camera: model && make && !model.toLowerCase().startsWith(make.split(' ')[0].toLowerCase()) ? `${make} ${model}` : model || make, make, model, lens: s(e[0xa434]), rend: num(e[0xa401]) || undefined, shutter: num(e[0x829a]), aperture: num(e[0x829d]), iso: num(e[0x8827]), focal: num(e[0x920a]), flash: typeof e[0x9209] === 'number' ? e[0x9209] & 1 : undefined,
      orient: num(a[0x112]) || 1, date: d && +d[1] > 1900 ? `${d[1]}-${d[2]}-${d[3]}T${d[4]}:${d[5]}:${d[6]}` : undefined, artist: s(a[0x13b]), copyright: s(a[0x8298]), desc: s(a[0x10e]), lat: deg(g[2], g[1]), lon: deg(g[4], g[3]) };
    for (const k in out) if (out[k] === undefined) delete out[k];
    return out;
  } catch { return null; }
}
const tag4 = (u, o) => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);
export function readExif(u) {
  try {
    if (u[0] === 0xff && u[1] === 0xd8) {
      for (let o = 2; o < u.length - 10 && u[o] === 0xff;) {
        const m = u[o + 1], len = u[o + 2] << 8 | u[o + 3];
        if (m === 0xe1 && tag4(u, o + 4) === 'Exif') return tiff(u.subarray(o + 10, o + 2 + len), 0);
        if (m === 0xda) break; o += 2 + len;
      }
    } else if (tag4(u, 0) === 'RIFF') {
      for (let o = 12; o < u.length - 8;) { const n = u[o + 4] | u[o + 5] << 8 | u[o + 6] << 16 | u[o + 7] << 24; if (n < 0) break; if (tag4(u, o) === 'EXIF') return tiff(u.subarray(o + 8, o + 8 + n), tag4(u, o + 8) === 'Exif' ? 6 : 0); o += 8 + n + (n & 1); }
    } else if (u[0] === 0x89) {
      for (let o = 8; o < u.length - 8;) { const n = (u[o] << 24 | u[o + 1] << 16 | u[o + 2] << 8 | u[o + 3]) >>> 0; if (tag4(u, o + 4) === 'eXIf') return tiff(u.subarray(o + 8, o + 8 + n), 0); o += 12 + n; }
    }
  } catch { /* no usable EXIF */ }
  return null;
}
export function readHeic(u) { for (let i = u.indexOf(0x45); i >= 0 && i < u.length - 14; i = u.indexOf(0x45, i + 1)) if (tag4(u, i) === 'Exif' && !u[i + 4] && !u[i + 5] && (u[i + 6] === 0x49 || u[i + 6] === 0x4d) && u[i + 6] === u[i + 7]) { const x = tiff(u.subarray(i + 6), 0); if (x) return x; } return null; }
export const RAW = /\.(cr2|cr3|nef|nrw|arw|srf|sr2|dng|raf|orf|rw2|pef|srw|3fr|iiq|rwl)$/i;
/* Browsers can't develop sensor data, so Lumaroom works on the largest JPEG the camera stored inside the RAW file. */
export function rawPreview(u) {
  let best = null;
  for (let i = u.indexOf(0xff); i >= 0 && i < u.length - 4; i = u.indexOf(0xff, i + 1)) {
    if (u[i + 1] !== 0xd8 || u[i + 2] !== 0xff) continue;
    let o = i + 2, w = 0, h = 0, ok = false;
    while (o < u.length - 9 && u[o] === 0xff) {
      const m = u[o + 1]; if (m === 0xff) { o++; continue; }
      const len = u[o + 2] << 8 | u[o + 3];
      if (m === 0xc0 || m === 0xc1 || m === 0xc2) { h = u[o + 5] << 8 | u[o + 6]; w = u[o + 7] << 8 | u[o + 8]; }
      else if (m === 0xc3) { w = 0; break; }                     // lossless sensor data, not a picture
      if (m === 0xda) { ok = w > 0; o += 2 + len; break; }
      if (len < 2) break; o += 2 + len;
    }
    if (!ok) continue;
    let end = -1;
    for (let k = u.indexOf(0xff, o); k >= 0 && k < u.length - 1; k = u.indexOf(0xff, k + 1)) if (u[k + 1] === 0xd9) { end = k + 2; break; }
    if (end < 0) continue;
    if (!best || w * h > best.w * best.h) best = { w, h, start: i, end };
    i = end - 1;
  }
  if (!best || best.w * best.h < 300000) return null;
  const jpeg = u.slice(best.start, best.end), own = readExif(jpeg);
  let meta = null; const id = u[0] << 8 | u[1];
  if (id === 0x4949 || id === 0x4d4d) meta = tiff(u, 0);
  meta = meta || own || {};
  return { jpeg, meta, orient: own ? 1 : meta.orient || 1 };     // a preview with its own EXIF already turns itself
}

/* ---------- writing ---------- */
export function exifSegment(p, camera) {
  const enc = new TextEncoder(), m = p.iptc || {}, x = p.exif || {};
  const str = v => { const b = enc.encode(v); const o = new Uint8Array(b.length + 1); o.set(b); return o; };
  const rat = v => { const o = new Uint8Array(8), d = new DataView(o.buffer); const den = v < 1 ? 1000000 : 10000; d.setUint32(0, Math.round(v * den)); d.setUint32(4, den); return o; };
  const A = [], E = [];
  const add = (l, t, type, data, n) => l.push({ t, type, data, n });
  const text = (l, t, v) => { if (v) { const d = str(v); add(l, t, 2, d, d.length); } };
  text(A, 0x10e, m.caption || m.title); if (camera) { text(A, 0x10f, x.make); text(A, 0x110, x.model); }
  text(A, 0x131, 'LumaRoom by ailona.io'); text(A, 0x13b, m.creator); text(A, 0x8298, m.copyright);
  if (camera) {
    if (x.shutter) add(E, 0x829a, 5, rat(x.shutter), 1); if (x.aperture) add(E, 0x829d, 5, rat(x.aperture), 1);
    if (x.iso) add(E, 0x8827, 3, new Uint8Array([x.iso >> 8 & 255, x.iso & 255]), 1);
    if (x.date) text(E, 0x9003, x.date.replace(/-/g, ':').replace('T', ' '));
    if (x.focal) add(E, 0x920a, 5, rat(x.focal), 1); text(E, 0xa434, x.lens);
  }
  if (E.length) add(A, 0x8769, 4, new Uint8Array(4), 1);
  A.sort((a, b) => a.t - b.t); E.sort((a, b) => a.t - b.t);
  const size = l => 2 + l.length * 12 + 4 + l.reduce((s, e) => s + (e.data.length > 4 ? e.data.length + (e.data.length & 1) : 0), 0);
  const total = 8 + size(A) + (E.length ? size(E) : 0); if (total > 60000) return null;
  const out = new Uint8Array(total + 10), dv = new DataView(out.buffer);
  out.set([0xff, 0xe1]); dv.setUint16(2, total + 8); out.set(enc.encode('Exif'), 4);
  const B = 10; dv.setUint16(B, 0x4d4d); dv.setUint16(B + 2, 42); dv.setUint32(B + 4, 8);
  const write = (l, off) => { let o = off, d = off + 2 + l.length * 12 + 4; dv.setUint16(B + o, l.length); o += 2;
    for (const e of l) { dv.setUint16(B + o, e.t); dv.setUint16(B + o + 2, e.type); dv.setUint32(B + o + 4, e.n);
      if (e.t === 0x8769) dv.setUint32(B + o + 8, 8 + size(A));
      else if (e.data.length > 4) { dv.setUint32(B + o + 8, d); out.set(e.data, B + d); d += e.data.length + (e.data.length & 1); } else out.set(e.data, B + o + 8);
      o += 12; } };
  write(A, 8); if (E.length) write(E, 8 + size(A));
  return out;
}
export async function withExif(blob, p, camera) {
  const seg = exifSegment(p, camera); if (!seg) return blob;
  return new Blob([blob.slice(0, 2), seg, blob.slice(2)], { type: 'image/jpeg' });
}
