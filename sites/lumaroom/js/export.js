/* Finished files: full-resolution render in tiles, resize, watermark, metadata, and one ZIP for several photos. */
import { outSize, norm } from './gl.js?v=202612301443';
import { withExif } from './exif.js?v=202612301443';
const blobOf = (c, type, q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('This browser could not write the file. Try a smaller size.')), type, q));
export async function renderFile(R, p, src, o) {
  const e = norm(p.edits); if (o.sharpen) e.shp = Math.min(150, e.shp + 22);
  const [ow, oh] = outSize(p, e), k = o.long ? Math.min(1, o.long / Math.max(ow, oh)) : 1, W = Math.max(1, Math.round(ow * k)), H = Math.max(1, Math.round(oh * k));
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); if (!g) throw new Error('Not enough memory for this size.');
  g.fillStyle = '#fff'; if (o.type === 'image/jpeg') g.fillRect(0, 0, W, H);
  const T = Math.min(2048, R.max);
  for (let y = 0; y < H; y += T) for (let x = 0; x < W; x += T) { const w = Math.min(T, W - x), h = Math.min(T, H - y); g.drawImage(R.draw(src, p, e, w, h, [x / W, y / H, w / W, h / H]), 0, 0, w, h, x, y, w, h); }
  if (o.mark) { const s = Math.max(12, Math.round(Math.max(W, H) * .018)); g.font = `600 ${s}px "Space Grotesk", system-ui, sans-serif`; g.textAlign = 'right'; g.textBaseline = 'alphabetic'; g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = s * .35; g.fillStyle = 'rgba(255,255,255,.82)'; g.fillText(o.mark, W - s * 1.1, H - s * 1.1, W - s * 2.2); }
  let b = await blobOf(c, o.type, o.quality); c.width = c.height = 1;
  if (b.type !== o.type) throw new Error('This browser can’t write that format. Choose JPEG.');
  if (o.type === 'image/jpeg' && o.meta !== 'none') b = await withExif(b, p, o.meta === 'all');
  return b;
}
let T; const crc = u => { T ||= Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; }); let c = -1; for (let i = 0; i < u.length; i++) c = T[(c ^ u[i]) & 255] ^ c >>> 8; return (c ^ -1) >>> 0; };
export async function zip(files) {
  const parts = [], cen = []; let off = 0; const enc = new TextEncoder();
  for (const { name, blob } of files) {
    const n = enc.encode(name), sum = crc(new Uint8Array(await blob.arrayBuffer())), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x504b0304); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 0x21, true); h.setUint32(14, sum, true); h.setUint32(18, blob.size, true); h.setUint32(22, blob.size, true); h.setUint16(26, n.length, true);
    const d = new DataView(new ArrayBuffer(46)); d.setUint32(0, 0x504b0102); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x800, true); d.setUint16(14, 0x21, true); d.setUint32(16, sum, true); d.setUint32(20, blob.size, true); d.setUint32(24, blob.size, true); d.setUint16(28, n.length, true); d.setUint32(42, off, true);
    parts.push(h.buffer, n, blob); cen.push(d.buffer, n); off += 30 + n.length + blob.size;
  }
  if (off > 0xfffffff0) throw new Error('More than 4 GB in one go. Export fewer photos at a time.');
  const size = cen.reduce((s, x) => s + x.byteLength, 0), z = new DataView(new ArrayBuffer(22)); z.setUint32(0, 0x504b0506); z.setUint16(8, files.length, true); z.setUint16(10, files.length, true); z.setUint32(12, size, true); z.setUint32(16, off, true);
  return new Blob([...parts, ...cen, z.buffer], { type: 'application/zip' });
}
export function save(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
