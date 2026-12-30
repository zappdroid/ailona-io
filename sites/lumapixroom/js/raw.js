/* Camera RAW: LibRaw (WebAssembly, in a worker) turns the sensor data into 16-bit linear colour; the engine keeps that range while you edit. */
let mod;
const lib = () => mod ||= import('../../lumaroom/vendor/libraw/index.js?v=202612302005').then(m => m.default).catch(e => { mod = null; throw e; });
export async function decode(u8, half) {
  const C = await lib(), r = new C(); try {
    await r.open(u8, { useCameraWb: true, outputBps: 16, gamm: [1, 1, 0, 0, 0, 0], noAutoBright: true, outputColor: 1, highlight: 2, userQual: 3, halfSize: !!half });
    const m = await r.metadata(true) || {}, i = await r.imageData().catch(() => null); if (!i?.data || !i.width || !(i.data instanceof Uint16Array) || (i.colors !== 3 && i.colors !== 1)) throw new Error('this RAW format is not supported');
    let d = i.data; if (i.colors === 1) { d = new Uint16Array(i.width * i.height * 3); for (let k = 0; k < i.width * i.height; k++) d[k * 3] = d[k * 3 + 1] = d[k * 3 + 2] = i.data[k]; } return { w: i.width, h: i.height, d, m };
  } finally { r.dispose(); }
}
export function shrink(R, max) {
  const s = Math.min(1, max / Math.max(R.w, R.h)); if (s === 1) return R; const w = Math.max(1, Math.round(R.w * s)), h = Math.max(1, Math.round(R.h * s)), d = new Uint16Array(w * h * 3), fx = R.w / w, fy = R.h / h;
  for (let y = 0; y < h; y++) { const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy)); for (let x = 0; x < w; x++) { const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx)); let a = 0, b = 0, c = 0; for (let q = y0; q < y1; q++) for (let p = x0, i = (q * R.w + x0) * 3; p < x1; p++, i += 3) { a += R.d[i]; b += R.d[i + 1]; c += R.d[i + 2]; } const n = (y1 - y0) * (x1 - x0), j = (y * w + x) * 3; d[j] = a / n; d[j + 1] = b / n; d[j + 2] = c / n; } }
  return { w, h, d, m: R.m };
}
const enc = v => v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055, dec = v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
/* same curve as the shader's starting look */
const look = (x, g) => { const vm = 1 + (Math.max(1, enc(g)) - 1) * .35, k = .62, v = enc(x * g); let c = v; if (vm > 1 && v > k) { const m = (vm - k) / (1 - k), t = (v - k) / (vm - k); c = k + (1 - k) * m * t / (1 + (m - 1) * t); } c = Math.min(1, c); return c + (c * c * (3 - 2 * c) - c) * .5; };
const median = (n, f) => { const h = new Uint32Array(2048); let c = 0; for (let i = 0; i < n; i++) { const y = f(i); if (y >= 0) { h[Math.min(2047, Math.sqrt(y) * 2047 | 0)]++; c++; } } let a = 0, i = 0; while (i < 2047 && (a += h[i]) < c / 2) i++; return (i / 2047) ** 2; };
/* brightness that matches the camera's own picture, or a sensible middle when there is none */
export function gain(R, jpeg) {
  const md = Math.max(1e-5, median(R.d.length / 3, i => (R.d[i * 3] * .2126 + R.d[i * 3 + 1] * .7152 + R.d[i * 3 + 2] * .0722) / 65535)); let want = .42;
  if (jpeg) { const c = document.createElement('canvas'), k = 200 / Math.max(jpeg.width, jpeg.height); c.width = Math.max(1, Math.round(jpeg.width * k)); c.height = Math.max(1, Math.round(jpeg.height * k)); const g = c.getContext('2d'); g.drawImage(jpeg, 0, 0, c.width, c.height); const a = g.getImageData(0, 0, c.width, c.height).data; want = enc(median(a.length / 4, i => dec((a[i * 4] * .2126 + a[i * 4 + 1] * .7152 + a[i * 4 + 2] * .0722) / 255))); }
  let lo = .5, hi = 16; for (let i = 0; i < 26; i++) { const g = Math.sqrt(lo * hi); look(md, g) < want ? lo = g : hi = g; } return +Math.max(1, Math.min(12, lo)).toFixed(3);
}
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer), half = v => { f32[0] = v; const x = u32[0], e = (x >> 23 & 255) - 112; return e <= 0 ? (e < -10 ? 0 : (x & 0x7fffff | 0x800000) >> 14 - e) : e << 10 | x >> 13 & 0x3ff; };
/* pixels for the engine: 16-bit float for the screen copy, 10 bits a channel for the full picture */
export function pixels(R, g, pack) {
  const sc = Math.max(1, enc(g)), T = new Uint32Array(65536), n = R.w * R.h; for (let i = 0; i < 65536; i++) { const v = Math.min(1, enc(i / 65535 * g) / sc); T[i] = pack ? Math.round(v * 1023) : half(v); }
  if (pack) { const o = new Uint32Array(n); for (let i = 0, j = 0; i < n; i++, j += 3) o[i] = (3 << 30 | T[R.d[j + 2]] << 20 | T[R.d[j + 1]] << 10 | T[R.d[j]]) >>> 0; return { data: o, sc, pack: true }; }
  const o = new Uint16Array(n * 4); for (let i = 0, j = 0; i < n; i++, j += 3) { o[i * 4] = T[R.d[j]]; o[i * 4 + 1] = T[R.d[j + 1]]; o[i * 4 + 2] = T[R.d[j + 2]]; o[i * 4 + 3] = 0x3c00; } return { data: o, sc };
}
