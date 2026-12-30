/* Built-in looks and the .xmp preset reader. A preset is a partial edit recipe laid over the photo. */
import { fresh } from './gl.js?v=202612301949';
const c = m => ({ m, r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]] });
const hsl = (h, s, l) => ({ h: h || Array(8).fill(0), s: s || Array(8).fill(0), l: l || Array(8).fill(0) });
export const PRESETS = [
  ['Property', [
    ['Bright interior', { exp: .45, hi: -55, sh: 45, wh: 12, cla: 8, vib: 10, temp: -6 }],
    ['Clean listing', { exp: .25, con: 10, hi: -35, sh: 30, wh: 15, bl: -6, cla: 14, deh: 6, vib: 14 }],
    ['Marina dusk', { exp: .15, con: 14, hi: -40, sh: 28, cla: 12, vib: 22, temp: -10, gs: { h: 225, s: 28, l: 0 }, gh: { h: 38, s: 30, l: 0 } }],
    ['Window rescue', { hi: -90, wh: -25, sh: 55, exp: .1, cla: 6 }]]],
  ['Colour', [
    ['Golden hour', { temp: 20, tint: 4, exp: .12, hi: -25, sh: 15, vib: 18, gh: { h: 42, s: 35, l: 0 }, gs: { h: 18, s: 14, l: 0 } }],
    ['Teal and copper', { con: 12, hi: -20, sh: 12, vib: 8, gs: { h: 192, s: 45, l: 0 }, gh: { h: 30, s: 38, l: 0 }, hsl: hsl([0, 0, -20, 0, 0, -18, 0, 0], [0, 10, -10, -30, 0, 0, -20, -20]) }],
    ['River morning', { temp: 8, con: -8, hi: -30, sh: 25, deh: -14, vib: 12, gh: { h: 48, s: 26, l: 0 }, gs: { h: 262, s: 18, l: 4 } }],
    ['Vivid', { con: 16, cla: 12, vib: 38, sat: 6, hi: -18, bl: -8 }],
    ['Soft skin', { tex: -28, cla: -10, exp: .15, hi: -20, sh: 14, vib: 6, hsl: hsl([4, 0, 0, 0, 0, 0, 0, 0], [-8, -6, 0, 0, 0, 0, 0, 0], [6, 10, 0, 0, 0, 0, 0, 0]) }]]],
  ['Film', [
    ['Faded print', { con: -14, vib: -10, curve: c([[0, .09], [.28, .27], [.72, .76], [1, .95]]), grn: 18, gs: { h: 205, s: 16, l: 0 }, gh: { h: 45, s: 18, l: 0 } }],
    ['Slide film', { con: 22, vib: 24, bl: -12, hi: -20, sh: 10, grn: 8, curve: c([[0, 0], [.25, .2], [.75, .81], [1, 1]]) }],
    ['Late night', { exp: -.2, con: 18, temp: -14, tint: 8, hi: -30, gs: { h: 210, s: 40, l: 0 }, gm: { h: 180, s: 12, l: 0 }, vig: -28, grn: 22 }]]],
  ['Black and white', [
    ['Classic mono', { bw: 1, con: 14, cla: 10 }],
    ['Dark sky mono', { bw: 1, con: 24, cla: 22, hi: -30, hsl: hsl(0, 0, [10, 14, 8, 0, -30, -60, -20, 0]), vig: -18 }],
    ['Matte mono', { bw: 1, con: -6, curve: c([[0, .1], [.3, .3], [.75, .78], [1, .94]]), grn: 26 }],
    ['Warm mono', { bw: 1, con: 10, gs: { h: 32, s: 34, l: 0 }, gh: { h: 44, s: 20, l: 0 } }]]],
];
/* Lightroom .xmp presets: the settings Lumaroom also has are carried over */
export function readXmp(text) {
  const d = new DOMParser().parseFromString(text, 'text/xml'); if (d.querySelector('parsererror')) return null;
  const nodes = [...d.getElementsByTagName('*')], a = {};
  for (const n of nodes) { for (const x of n.attributes) if (x.prefix === 'crs' || x.name.startsWith('crs:')) a[x.localName] = x.value; if (n.prefix === 'crs' && !n.children.length) a[n.localName] = n.textContent.trim(); }
  const e = {}, base = fresh(), f = k => { const v = parseFloat(a[k]); return isFinite(v) ? v : undefined; };
  const set = (k, s, scale = 1) => { const v = f(s); if (v !== undefined) e[k] = Math.max(-100, Math.min(100, v * scale)); };
  for (const [k, s] of [['exp', 'Exposure2012'], ['con', 'Contrast2012'], ['hi', 'Highlights2012'], ['sh', 'Shadows2012'], ['wh', 'Whites2012'], ['bl', 'Blacks2012'], ['tex', 'Texture'], ['cla', 'Clarity2012'], ['deh', 'Dehaze'], ['vib', 'Vibrance'], ['sat', 'Saturation'], ['nr', 'LuminanceSmoothing'], ['nrc', 'ColorNoiseReduction'], ['vig', 'PostCropVignetteAmount'], ['vmid', 'PostCropVignetteMidpoint'], ['vfea', 'PostCropVignetteFeather'], ['grn', 'GrainAmount'], ['grs', 'GrainSize'], ['grr', 'GrainFrequency'], ['vrnd', 'PostCropVignetteRoundness'], ['vhi', 'PostCropVignetteHighlightContrast'], ['shd', 'SharpenDetail'], ['shpm', 'SharpenEdgeMasking'], ['nrd', 'LuminanceNoiseReductionDetail'], ['nrk', 'LuminanceNoiseReductionContrast'], ['nrcd', 'ColorNoiseReductionDetail'], ['nrcs', 'ColorNoiseReductionSmoothness'], ['temp', 'IncrementalTemperature'], ['tint', 'IncrementalTint'], ['gbal', 'SplitToningBalance']]) set(k, s);
  if (e.exp !== undefined) e.exp = Math.max(-5, Math.min(5, e.exp));
  set('shp', 'Sharpness', 2 / 3); if (/true/i.test(a.ConvertToGrayscale) || /Monochrome/i.test(a.Look || a.CameraProfile || '')) e.bw = 1;
  const names = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'], H = base.hsl; let any = 0;
  names.forEach((n, i) => { for (const [k, p] of [['h', 'HueAdjustment'], ['s', 'SaturationAdjustment'], ['l', 'LuminanceAdjustment']]) { const v = f(p + n); if (v) { H[k][i] = v; any = 1; } } const g = f('GrayMixer' + n); if (g && e.bw) { H.l[i] = g; any = 1; } }); if (any) e.hsl = H;
  for (const [k, h, s, l] of [['gs', 'SplitToningShadowHue', 'SplitToningShadowSaturation', 'ColorGradeShadowLum'], ['gh', 'SplitToningHighlightHue', 'SplitToningHighlightSaturation', 'ColorGradeHighlightLum'], ['gm', 'ColorGradeMidtoneHue', 'ColorGradeMidtoneSat', 'ColorGradeMidtoneLum']]) if (f(s) || f(l)) e[k] = { h: f(h) || 0, s: f(s) || 0, l: f(l) || 0 };
  const cur = base.curve; let hasC = 0; for (const [k, n] of [['m', 'ToneCurvePV2012'], ['r', 'ToneCurvePV2012Red'], ['g', 'ToneCurvePV2012Green'], ['b', 'ToneCurvePV2012Blue']]) { const el = nodes.find(x => x.localName === n); if (!el) continue; const pts = [...el.getElementsByTagName('*')].filter(x => x.localName === 'li').map(x => x.textContent.split(',').map(v => parseFloat(v) / 255)).filter(p => p.length === 2 && p.every(isFinite)); if (pts.length > 1) { cur[k] = pts; hasC = 1; } } if (hasC) e.curve = cur;
  { const pc = {}; let any = 0; for (const [k, n] of [['h', 'ParametricHighlights'], ['l', 'ParametricLights'], ['d', 'ParametricDarks'], ['s', 'ParametricShadows']]) { pc[k] = f(n) || 0; any ||= pc[k]; } if (any) e.pc = pc; const r = f('SharpenRadius'); if (r) e.shr = Math.round(r * 10); }
  const nm = nodes.find(x => x.localName === 'Name'); const name = nm && nm.textContent.trim();
  return Object.keys(e).length ? { name, e } : null;
}
