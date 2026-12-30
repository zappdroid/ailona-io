/* Face finding and grouping, on this device only. The models load the first time they are used. */
let api;
export async function load() {
  if (api) return api; const base = new URL('../../lumaroom/vendor/faces/', import.meta.url).href, m = await import(base + 'face-api.esm.js');
  try { await m.tf.setBackend('webgl'); await m.tf.ready(); } catch { await m.tf.setBackend('cpu'); await m.tf.ready(); }
  await Promise.all([m.nets.ssdMobilenetv1.loadFromUri(base), m.nets.faceLandmark68Net.loadFromUri(base), m.nets.faceRecognitionNet.loadFromUri(base)]); return api = m;
}
/* faces as { b: [x, y, w, h] in 0..1, d: 128 numbers } */
export async function find(img) {
  const m = await load(), k = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const r = await m.detectAllFaces(c, new m.SsdMobilenetv1Options({ minConfidence: .55, maxResults: 40 })).withFaceLandmarks().withFaceDescriptors();
  return r.filter(f => f.detection.box.width > 22).map(f => { const b = f.detection.box; return { b: [b.x / c.width, b.y / c.height, b.width / c.width, b.height / c.height].map(x => +x.toFixed(4)), d: [...f.descriptor].map(x => +x.toFixed(3)) }; });
}
export const dist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };
/* puts each new face with the closest existing group, or starts a group */
export function group(faces, all, uid, limit = .5) {
  const G = new Map(); for (const f of all) if (f.c) { const g = G.get(f.c) || { n: 0, s: Array(128).fill(0) }; g.n++; f.d.forEach((x, i) => { g.s[i] += x; }); G.set(f.c, g); }
  for (const f of faces) { let best = limit, id = null; for (const [k, g] of G) { const v = dist(f.d, g.s.map(x => x / g.n)); if (v < best && !(f.no || []).includes(k)) { best = v; id = k; } } id ||= 'c' + uid(); const g = G.get(id) || { n: 0, s: Array(128).fill(0) }; g.n++; f.d.forEach((x, i) => { g.s[i] += x; }); G.set(id, g); f.c = id; }
}
