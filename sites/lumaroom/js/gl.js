/* Lumaroom develop engine: one WebGL2 context renders every view, thumbnail and export from the untouched original plus the edit recipe. */
export const HUES = [0, 30, 60, 120, 180, 225, 270, 315];
const z8 = () => [0, 0, 0, 0, 0, 0, 0, 0], line = () => [[0, 0], [1, 1]];
export const fresh = () => ({ pf: { id: '', a: 100 }, temp: 0, tint: 0, exp: 0, con: 0, hi: 0, sh: 0, wh: 0, bl: 0, tex: 0, cla: 0, deh: 0, vib: 0, sat: 0, bw: 0,
  pc: { h: 0, l: 0, d: 0, s: 0 }, curve: { m: line(), r: line(), g: line(), b: line() }, hsl: { h: z8(), s: z8(), l: z8() },
  gs: { h: 0, s: 0, l: 0 }, gm: { h: 0, s: 0, l: 0 }, gh: { h: 0, s: 0, l: 0 }, gbal: 0,
  shp: 0, shr: 10, shd: 25, shpm: 0, nr: 0, nrd: 50, nrk: 0, nrc: 0, nrcd: 50, nrcs: 50, vig: 0, vmid: 50, vfea: 50, vrnd: 0, vhi: 0, grn: 0, grs: 25, grr: 50,
  ca: { on: 0, r: 0, b: 0 }, lens: { on: 0, d: 0, v: 0, p: null, ad: 100, av: 100 },
  up: { m: 'off', r: 0, h: 0, v: 0, g: [] }, gd: 0, gv: 0, gh2: 0, gr: 0, gas: 0, gsc: 100, gx: 0, gy: 0, cc: 1, ac: 1,
  masks: [], heal: [], crop: { x: 0, y: 0, w: 1, h: 1 }, ang: 0, rot: 0, fx: 0, fy: 0 });
/* settings tied to one photo: presets leave them alone and plain copy and paste skips them */
export const GEO = ['crop', 'ang', 'rot', 'fx', 'fy', 'ac', 'cc', 'up', 'gd', 'gv', 'gh2', 'gr', 'gas', 'gsc', 'gx', 'gy', 'ca', 'lens', 'masks', 'heal'];
export const LOCAL = { exp: 0, con: 0, hi: 0, sh: 0, wh: 0, bl: 0, temp: 0, tint: 0, sat: 0, cla: 0, deh: 0, shp: 0, nr: 0, h: 0, s: 0 };
export const clone = o => JSON.parse(JSON.stringify(o));
export const norm = e => ({ ...fresh(), ...(e ? clone(e) : {}) });
export const edited = e => !!e && JSON.stringify(norm(e)) !== JSON.stringify(fresh());

/* ---------- geometry ---------- */
export const frame = (p, e) => e.rot % 2 ? [p.h, p.w] : [p.w, p.h];
export function outSize(p, e) { const [W, H] = frame(p, e); return [Math.max(1, Math.round(W * e.crop.w)), Math.max(1, Math.round(H * e.crop.h))]; }
function mat(e) { let [a, b, c, d] = [1, 0, 0, 1];                       // source = M · output (centred coordinates)
  for (let i = 0; i < (e.rot % 4 + 4) % 4; i++) [a, b, c, d] = [c, d, -a, -b];
  const f = e.fx ? -1 : 1, g = e.fy ? -1 : 1; return [a * f, b * g, c * f, d * g]; }
/* ---------- perspective: 3×3 matrices on a plane where the long half-side is 1 ---------- */
const mul = (a, b) => { const o = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[j + 3] + a[i * 3 + 2] * b[j + 6]); return o; };
const inv = m => { const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C || 1e-9; return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(x => x / D); };
export const at3 = (m, x, y) => { const z = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / z, (m[3] * x + m[4] * y + m[5]) / z, z]; };
export const rotM = a => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1], perM = (h, v) => [1, 0, 0, 0, 1, 0, h, v, 1];
export const upM = u => mul(perM(u.h, u.v), rotM(u.r));
export function forward(e) { const r = e.gr * Math.PI / 180, a = Math.exp(e.gas / 100 * .35), s = e.gsc / 100; let m = e.up.m === 'off' ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : upM(e.up);
  m = mul(perM(e.gh2 / 100 * .45, e.gv / 100 * .45), m); m = mul([a, 0, 0, 0, 1 / a, 0, 0, 0, 1], mul(rotM(r), m)); return mul([s, 0, e.gx / 100, 0, s, e.gy / 100, 0, 0, 1], m); }
export const bendOf = e => (e.lens.on ? e.lens.d / 100 * .16 : 0) + e.gd / 100 * .28;
/* lens profile: how far from the centre the original holds the point that belongs at r (long half-side = 1) */
const lensF = e => { const q = e.lens.on && e.lens.p?.q, a = (e.lens.ad ?? 100) / 100; return q && a ? r => 1 + (q[0] + r * (q[1] + r * (q[2] + r * (q[3] + r * q[4]))) - 1) * a : null; };
export const warped = e => !!(e.gd || e.gv || e.gh2 || e.gr || e.gas || e.gsc !== 100 || e.gx || e.gy || (e.lens.on && (e.lens.d || (e.lens.p?.q && e.lens.ad))) || (e.up.m !== 'off' && (e.up.r || e.up.h || e.up.v)));
/* to(u, v): finished picture (0..1) → original (0..1).  from(u, v): the way back. */
export function mapper(p, e) {
  const [W, H] = frame(p, e), L = Math.max(W, H) / 2, a = e.ang * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), F = forward(e), G = inv(F), k = bendOf(e), m = mat(e), lf = lensF(e), bend = r2 => (1 - k * r2) * (lf ? lf(Math.sqrt(r2)) : 1);
  return {
    to(u, v, K = e.crop) { const x = (K.x + u * K.w - .5) * W, y = (K.y + v * K.h - .5) * H; let [X, Y, z] = at3(G, (x * c + y * s) / L, (-x * s + y * c) / L); if (z <= .02) return [9, 9]; const b = bend(X * X + Y * Y); X *= b * L / W; Y *= b * L / H; return [m[0] * X + m[1] * Y + .5, m[2] * X + m[3] * Y + .5]; },
    plane(su, sv) { const x = su - .5, y = sv - .5, X = (m[0] * x + m[2] * y) * W / L, Y = (m[1] * x + m[3] * y) * H / L; let b = 1; for (let i = 0; i < 10; i++) b = bend((X * X + Y * Y) / (b * b)); return [X / b, Y / b]; },
    from(su, sv, K = e.crop) { const q = this.plane(su, sv), [X, Y] = at3(F, q[0], q[1]); const x = (X * c - Y * s) * L / W + .5, y = (X * s + Y * c) * L / H + .5; return [(x - K.x) / K.w, (y - K.y) / K.h]; },
  };
}
export const toSource = (p, e, u, v) => mapper(p, e).to(u, v);
const RIM = []; for (let i = 0; i < 6; i++) { const t = i / 6; RIM.push([t, 0], [1, t], [1 - t, 1], [0, 1 - t]); }
export function cropOk(p, e, k = e.crop, M = mapper(p, e)) {
  if (k.w < .02 || k.h < .02) return false; if (!e.cc) return k.x > -.0006 && k.y > -.0006 && k.x + k.w < 1.0006 && k.y + k.h < 1.0006;
  return RIM.every(([u, v]) => M.to(u, v, k).every(t => t > -.0006 && t < 1.0006));
}
export function fitCrop(p, e) {
  const M = mapper(p, e); if (cropOk(p, e, e.crop, M)) return e;
  const k = e.crop; let cx = k.x + k.w / 2, cy = k.y + k.h / 2;
  const at = (s, x, y) => ({ x: x - k.w * s / 2, y: y - k.h * s / 2, w: k.w * s, h: k.h * s });
  if (!cropOk(p, e, at(Math.max(.1, .025 / Math.min(k.w, k.h)), cx, cy), M)) cx = cy = .5;
  let lo = .02, hi = 1; for (let i = 0; i < 18; i++) { const m = (lo + hi) / 2; cropOk(p, e, at(m, cx, cy), M) ? lo = m : hi = m; }
  e.crop = at(lo, cx, cy); return e;
}
/* after a straighten or perspective change: an untouched crop grows back to the largest clean frame, a hand-made one is only pulled inside */
export function refit(p, e) {
  if (!e.ac) return fitCrop(p, e); e.crop = { x: 0, y: 0, w: 1, h: 1 }; const M = mapper(p, e); if (cropOk(p, e, e.crop, M)) return e;
  let best = 0, bx = .5, by = .5; for (let pass = 0, d = .12; pass < 4; pass++, d /= 2.6) { const ox = bx, oy = by; for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { const x = ox + i * d, y = oy + j * d; let lo = best, hi = 1.6; const ok = s => cropOk(p, e, { x: x - s / 2, y: y - s / 2, w: s, h: s }, M); if (!ok(lo + .002)) continue; for (let n = 0; n < 9; n++) { const m = (lo + hi) / 2; ok(m) ? lo = m : hi = m; } if (lo > best) { best = lo; bx = x; by = y; } } }
  if (best > .05) e.crop = { x: bx - best / 2, y: by - best / 2, w: best, h: best }; else fitCrop(p, e); return e;
}
export function turn(e, cw) { const k = e.crop, one = !!e.fx !== !!e.fy, r = (x, y) => cw ? [-y || 0, x] : [y, -x || 0];
  [e.gh2, e.gv] = r(e.gh2, e.gv); [e.gx, e.gy] = r(e.gx, e.gy); [e.up.h, e.up.v] = r(e.up.h, e.up.v); e.gas = -e.gas || 0;
  e.rot = (e.rot + ((cw ? 1 : -1) * (one ? -1 : 1)) + 4) % 4;
  e.crop = cw ? { x: 1 - k.y - k.h, y: k.x, w: k.h, h: k.w } : { x: k.y, y: 1 - k.x - k.w, w: k.h, h: k.w }; return e; }
export function flip(e, horizontal) { e.ang = -e.ang || 0; e.gr = -e.gr || 0; e.up.r = -e.up.r || 0; if (horizontal) { e.fx = e.fx ? 0 : 1; e.gh2 = -e.gh2 || 0; e.gx = -e.gx || 0; e.up.h = -e.up.h || 0; e.crop.x = 1 - e.crop.x - e.crop.w; } else { e.fy = e.fy ? 0 : 1; e.gv = -e.gv || 0; e.gy = -e.gy || 0; e.up.v = -e.up.v || 0; e.crop.y = 1 - e.crop.y - e.crop.h; } return e; }

/* ---------- tone curve: monotone cubic through the points ---------- */
export function curveFn(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0]), n = p.length;
  if (n < 2) return x => x;
  const d = [], m = []; for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-4, p[i + 1][0] - p[i][0]));
  m[0] = d[0]; m[n - 1] = d[n - 2]; for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) { if (!d[i]) { m[i] = m[i + 1] = 0; continue; } const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b; if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; } }
  return x => { if (x <= p[0][0]) return p[0][1]; if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0; while (x > p[i + 1][0]) i++; const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return Math.min(1, Math.max(0, (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * p[i + 1][1] + (t3 - t2) * h * m[i + 1])); };
}

/* the four region sliders (shadows, darks, lights, highlights) as one curve that never turns back on itself */
export function regionFn(c) {
  const T = new Float32Array(257); let top = 0; const b = (x, m, w) => { const t = (x - m) / w; return Math.exp(-t * t * 2.2); };
  for (let i = 0; i <= 256; i++) { const x = i / 256, edge = Math.min(1, x * 9, (1 - x) * 9); top = Math.max(top, x + edge * .0016 * (c.s * b(x, .13, .2) + c.d * b(x, .37, .22) + c.l * b(x, .63, .22) + c.h * b(x, .87, .2))); T[i] = Math.min(1, Math.max(0, top)); }
  return x => { const t = Math.min(1, Math.max(0, x)) * 256, i = Math.min(255, t | 0); return T[i] + (T[i + 1] - T[i]) * (t - i); };
}

/* ---------- shaders ---------- */
const VS = `#version 300 es
in vec2 a; out vec2 v; uniform float u_up; void main(){ v=vec2(a.x*.5+.5, u_up>0. ? a.y*.5+.5 : .5-a.y*.5); gl_Position=vec4(a,0.,1.); }`;
const HEAD = `#version 300 es
precision highp float; precision highp sampler2D; in vec2 v; out vec4 o_; const vec3 LW=vec3(.2126,.7152,.0722);`;
const PREP = HEAD + `uniform sampler2D u_t; uniform float u_sc; void main(){ vec3 c=texture(u_t,v).rgb*u_sc; o_=vec4(dot(c,LW),min(c.r,min(c.g,c.b)),0.,1.); }`;
const BLUR = HEAD + `uniform sampler2D u_t; uniform vec2 u_d; uniform float u_s; void main(){ vec4 s=vec4(0.); float w=0.; for(int i=-14;i<=14;i++){ float f=float(i),g=exp(-f*f/(2.*u_s*u_s)); s+=texture(u_t,v+u_d*f)*g; w+=g; } o_=s/w; }`;
const MAIN = HEAD + `
uniform sampler2D u_t,u_b1,u_b2,u_cv;
precision highp sampler3D; uniform sampler3D u_l3; uniform sampler2D u_A,u_B,u_C,u_D,u_O; uniform mat3 u_G; uniform float u_sc,u_lin,u_lq[5],u_lqa,u_lga,u_tc; uniform vec3 u_oc,u_lg,u_tr,u_tb; uniform float u_bend,u_L,u_lv,u_lut,u_slice,u_pf,u_mk,u_ov,u_caon,u_shr,u_shd,u_nrd,u_nrk,u_nrcd,u_nrcs,u_vrnd,u_vhi,u_grr; uniform vec2 u_ca,u_iso;
uniform vec4 u_view,u_crop,u_m; uniform vec2 u_frame,u_cs,u_px,u_asp;
uniform vec3 u_wb; uniform float u_exp,u_con,u_hi,u_sh,u_wh,u_bl,u_tex,u_cla,u_deh,u_vib,u_sat,u_bw,u_hasc,u_hash;
uniform vec3 u_hsl[8]; uniform float u_hue[9]; uniform vec3 u_g1,u_g2,u_g3,u_gl; uniform float u_gbal,u_hasg;
uniform float u_shp,u_shpm,u_nr,u_nrc,u_vig,u_vmid,u_vfea,u_grn,u_grs,u_clip,u_raw;
vec4 T2(vec2 p){ return texture(u_t,p)*u_sc; } vec4 T3(vec2 p){ return texture(u_t,p,-.4)*u_sc; }
vec3 lin(vec3 c){ return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)); }
vec3 enc(vec3 c){ c=max(c,0.); return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); }
float L(vec3 c){ return dot(c,LW); }
/* exposure with a highlight shoulder: white stays white, bright detail rolls off instead of clipping */
/* RAW holds more than the screen shows: the default lets the very brightest part clip, pulling Highlights down brings it back */
float gH=0.;
vec3 expo(vec3 c,float ev){ if(ev==0.&&u_sc<=1.) return c; float g=exp2(ev); vec3 x=enc(lin(c)*g); float vm=enc(lin(vec3(u_sc>1.?1.+(u_sc-1.)*mix(.35,1.,gH):1.))*g).r,k=.62; if(vm<=1.) return x;
  float m=(vm-k)/(1.-k); vec3 t=max((x-k)/(vm-k),0.); return mix(x,k+(1.-k)*m*t/(1.+(m-1.)*t),step(k,x)); }
/* the starting look of a RAW file: gentle contrast and colour over the plain sensor data */
vec3 rawBase(vec3 c){ if(u_lin<=0.) return c; c=clamp(c,0.,1.); c=mix(c,c*c*(3.-2.*c),.5); float g=L(c); return clamp(g+(c-g)*1.16,0.,1.); }
vec3 hsl(vec3 c){ float a=max(c.r,max(c.g,c.b)),b=min(c.r,min(c.g,c.b)),d=a-b,h=0.; if(d>1e-5){ if(a==c.r) h=mod((c.g-c.b)/d,6.); else if(a==c.g) h=(c.b-c.r)/d+2.; else h=(c.r-c.g)/d+4.; } return vec3(h*60.,a>0.?d/a:0.,a); }
vec3 rgb(vec3 h){ vec3 k=mod(vec3(5.,3.,1.)+h.x/60.,6.); return h.z-h.z*h.y*clamp(min(k,4.-k),0.,1.); }
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
void main(){
  vec2 o=u_view.xy+v*u_view.zw;
  if(o.x<0.||o.y<0.||o.x>1.||o.y>1.){ o_=vec4(0.); return; }
  vec2 p=(u_crop.xy+o*u_crop.zw-.5)*u_frame; vec3 P=u_G*vec3(vec2(p.x*u_cs.x+p.y*u_cs.y,-p.x*u_cs.y+p.y*u_cs.x)/u_L,1.);
  p=P.xy/P.z; { float r2=dot(p,p),r=sqrt(r2),b=1.-u_bend*r2; if(u_lqa>0.) b*=1.+(u_lq[0]+r*(u_lq[1]+r*(u_lq[2]+r*(u_lq[3]+r*u_lq[4])))-1.)*u_lqa; p*=b*u_L/u_frame; }
  vec2 uv=vec2(u_m.x*p.x+u_m.y*p.y,u_m.z*p.x+u_m.w*p.y)+.5;
  vec2 fw=fwidth(uv);
  if(u_lut<=0.&&(P.z<=.02||uv.x<-.0008||uv.y<-.0008||uv.x>1.0008||uv.y>1.0008)){ o_=vec4(0.); return; }
  vec3 c=u_lut>0.?vec3((gl_FragCoord.xy-.5)/(u_lut-1.),u_slice):T3(uv).rgb;
  if(u_raw>0.){ o_=vec4(rawBase(expo(c,0.)),1.); return; }
  vec2 px=max(u_px,fw*.7);
  if(u_caon>0.){ float tr=length((uv-.5)*2.*u_iso); c.r=T3(.5+(uv-.5)*(u_tc>0.?dot(u_tr,vec3(1.,tr,tr*tr)):1.+u_ca.x)).r; c.b=T3(.5+(uv-.5)*(u_tc>0.?dot(u_tb,vec3(1.,tr,tr*tr)):1.+u_ca.y)).b;
    float e0=0.; for(int i=0;i<4;i++){ vec2 d=i==0?vec2(1,0):i==1?vec2(-1,0):i==2?vec2(0,1):vec2(0,-1); e0=max(e0,abs(L(T2(uv+d*px*2.5).rgb)-L(c))); }
    float mg=min(c.r,c.b)-c.g, gr=c.g-max(c.r,c.b); float q=smoothstep(.12,.35,e0)*max(smoothstep(.03,.14,mg),smoothstep(.05,.16,gr)); c=mix(c,vec3(L(c)),q*.85); }
  vec4 A=vec4(0.),B=A,C=A,D=A; if(u_mk>0.){ A=texture(u_A,uv); B=texture(u_B,uv); C=texture(u_C,uv); D=texture(u_D,uv); }
  float ex=u_exp+A.x,con=clamp(u_con+A.y,-1.,1.),hi=clamp(u_hi+A.z,-1.5,1.5),sh=clamp(u_sh+A.w,-1.5,1.5),wh=u_wh+B.x,bl=u_bl+B.y,cla=clamp(u_cla+B.z,-1.5,1.5),deh=clamp(u_deh+B.w,-1.,1.),sat=max(-1.,u_sat+C.z),nr=clamp(u_nr+D.w,0.,1.),shp=max(0.,u_shp+C.w);
  if(nr>0.||u_nrc>0.){ float l0=L(c),wl=0.,wc=0.,sl=0.; vec3 sc=vec3(0.); float r=(.012+nr*.1)*mix(1.6,.5,u_nrd),cr=mix(.09,.012,u_nrcd); vec3 cc=c-l0;
    for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ vec2 d=vec2(x,y); vec3 s=T2(uv+d*px).rgb; float l=L(s),g=exp(-dot(d,d)*.22),q=g*exp(-(l-l0)*(l-l0)/(2.*r*r)); sl+=l*q; wl+=q;
      vec3 s2=T2(uv+d*px*mix(1.3,4.,u_nrcs)).rgb; float l2=L(s2); vec3 dc=s2-l2-cc; float q2=g*exp(-(l2-l0)*(l2-l0)/.03)*exp(-dot(dc,dc)/cr); sc+=(s2-l2)*q2; wc+=q2; }
    float nl=mix(l0,sl/wl,min(1.,nr*1.6)); nl+=u_nrk*nr*.7*(nl-texture(u_b2,uv).r); vec3 nc=mix(c-l0,sc/wc,u_nrc); c=clamp(nl+nc,0.,max(1.,u_sc)); }
  if(shp>0.){ vec2 R=px*u_shr; float l0=L(c),b=0.; b+=L(T2(uv+R*vec2(1,0)).rgb)+L(T2(uv-R*vec2(1,0)).rgb)+L(T2(uv+R*vec2(0,1)).rgb)+L(T2(uv-R*vec2(0,1)).rgb);
    b+=.7*(L(T2(uv+R).rgb)+L(T2(uv-R).rgb)+L(T2(uv+R*vec2(1,-1)).rgb)+L(T2(uv+R*vec2(-1,1)).rgb)); b=(b+l0)/7.8;
    float d=l0-b,e=mix(1.,smoothstep(.01,.09,abs(d)),u_shpm)*mix(smoothstep(0.,.03,abs(d)),1.,min(1.,u_shd*2.)),lim=mix(.09,.3,u_shd); c=clamp(c+clamp(d*shp*2.2*e,-lim,lim),0.,max(1.,u_sc)); }
  gH=clamp(-hi*1.25,0.,1.);
  vec3 b1=texture(u_b1,uv).rgb; float b2=texture(u_b2,uv).r; if(u_lut>0.){ b1=vec3(L(c),min(c.r,min(c.g,c.b)),0.); b2=b1.r; }
  vec3 wb=u_wb; if(C.x!=0.||C.y!=0.){ vec3 g=exp2(vec3(C.x*.5,-C.y*.3,-C.x*.5)); wb*=g/dot(g,LW); }
  c=enc(lin(c)*wb); if(u_lv!=0.){ vec2 q=(uv-.5)*2.*u_iso; c=enc(lin(c)*max(0.,1.+u_lv*dot(q,q))); } if(u_lga>0.){ vec2 q=(uv-.5)*2.*u_iso; float r2=dot(q,q); c=enc(lin(c)*(1.+(1./max(.12,1.+r2*(u_lg.x+r2*(u_lg.y+r2*u_lg.z)))-1.)*u_lga)); } c=rawBase(expo(c,ex));
  float lb=rawBase(expo(vec3(b1.r),ex)).r, ls=rawBase(expo(vec3(b2),ex)).r;
  if(deh!=0.){ float A=.96; if(deh>0.){ float t=1.-deh*.82*min(1.,expo(vec3(b1.g),ex).r/A); t=max(t,.18); c=(c-A*(1.-t))/t; float g=L(c); c=g+(c-g)*(1.+.12*deh); } else { float a=-deh*.5; c=mix(c,vec3(.86),a*(.45+.55*lb)); } c=max(c,0.); }
  float l=L(c), m=clamp(mix(lb,l,.4),0.,1.);
  if(sh!=0.) c*=exp2(sh*(sh>0.?1.05:.9)*pow(1.-smoothstep(0.,.62,m),1.3)*smoothstep(-.02,.12,l+.03));
  if(hi!=0.) c*=exp2(hi*(hi>0.?.45:.62)*smoothstep(.38,1.,m));
  if(wh!=0.) c*=1.+wh*.3*smoothstep(.3,1.,L(c));
  if(bl!=0.) c+=bl*.14*(1.-smoothstep(0.,.45,L(c)));
  if(cla!=0.){ float d=l-lb; c*=1.+clamp(cla*.75*d*(1.-pow(abs(2.*l-1.),3.)),-.35,.45)/max(l,.12); }
  if(u_tex!=0.){ float d=l-ls; c*=1.+clamp(u_tex*1.1*d,-.25,.3)/max(l,.15); }
  c=clamp(c,0.,1.);
  if(con>0.) c=mix(c,c*c*(3.-2.*c),con*.85); else if(con<0.) c=mix(c,.46+(c-.46)*.45,-con*.8);
  if(u_pf>0.) c=clamp(mix(c,texture(u_l3,c*32./33.+.5/33.).rgb,u_pf),0.,1.);
  if(u_hasc>0.){ vec3 q=c*(255./256.)+.5/256.; c=vec3(texture(u_cv,vec2(q.r,.5)).r,texture(u_cv,vec2(q.g,.5)).g,texture(u_cv,vec2(q.b,.5)).b); }
  if(u_hash>0.){ vec3 h=hsl(c); vec3 a=vec3(0.); for(int i=0;i<8;i++){ float x=h.x; if(x>=u_hue[i]&&x<u_hue[i+1]){ float t=(x-u_hue[i])/(u_hue[i+1]-u_hue[i]); t=t*t*(3.-2.*t); a=mix(u_hsl[i],u_hsl[int(mod(float(i+1),8.))],t); } }
    float k=smoothstep(.02,.22,h.y); h.x=mod(h.x+a.x*32.*k+360.,360.); h.y=clamp(h.y*(1.+a.y),0.,1.); vec3 n=rgb(h); float l0=L(c),l1=L(n); n*=l1>.001?mix(1.,l0/l1,.55):1.; n*=exp2(a.z*(u_bw>0.?1.5:.9)*k*mix(h.y,1.,.35)); c=clamp(n,0.,1.); }
  if(u_bw>0.) c=vec3(L(c));
  else { float g=L(c),s=hsl(c).y; if(u_vib!=0.){ float skin=1.-.5*smoothstep(35.,0.,abs(hsl(c).x-22.)); c=g+(c-g)*max(0.,1.+u_vib*(u_vib>0.?(1.-s)*(1.-s)*1.5*skin:.75*(1.-s*.5))); } if(sat!=0.) c=g+(c-g)*(1.+sat*(sat>0.?1.1:1.)); c=clamp(c,0.,1.); }
  if(u_hasg>0.){ float g=L(c),b=u_gbal*.25; float ws=1.-smoothstep(0.,.55-b,g),wh=smoothstep(.45-b,1.,g),wm=1.-ws-wh; wm=max(wm,0.);
    c+=(u_g1*ws+u_g2*wm+u_g3*wh)*(.35+.65*(1.-abs(2.*g-1.))); c*=1.+u_gl.x*ws*.6+u_gl.y*wm*.5+u_gl.z*wh*.4; if(u_gl.x>0.) c+=u_gl.x*ws*.08; c=clamp(c,0.,1.); }
  if(u_mk>0.){ float g=L(c); c=clamp(c+D.rgb*(.35+.65*(1.-abs(2.*g-1.))),0.,1.); }
  if(u_vig!=0.){ vec2 q=abs(o-.5)*2.*mix(vec2(1.),u_asp,clamp(.35+u_vrnd*.65,0.,1.)); float n=u_vrnd<0.?2.-u_vrnd*7.:2.; float d=pow(pow(q.x,n)+pow(q.y,n),1./n)/pow(2.,1./n),f=.08+u_vfea*.6,mid=.25+u_vmid*.75,w=smoothstep(mid-f*.6,mid+f*.8,d); if(u_vig<0.) w*=1.-u_vhi*smoothstep(.55,.95,L(c)); c=u_vig<0.?c*(1.+u_vig*w*.92):mix(c,vec3(1.),u_vig*w*.85); }
  if(u_grn>0.){ vec2 q=o*u_asp*mix(1900.,620.,u_grs); float n=noise(q)+.6*noise(q*2.1+7.)-.8; n*=mix(1.,.25+1.5*noise(q*.21+3.),u_grr); float g=L(c); c+=n*u_grn*.32*(.35+.65*(1.-pow(abs(2.*g-1.),2.))); }
  if(u_lut>0.){ o_=vec4(clamp(c,0.,1.),1.); return; }
  if(u_ov>0.) c=mix(c,u_oc,texture(u_O,uv).r*.55);
  c=clamp(c,0.,1.); c+=(hash(gl_FragCoord.xy)-.5)/255.;
  if(u_clip>0.){ if(max(c.r,max(c.g,c.b))>=.996) c=vec3(1.,.18,.18); else if(max(c.r,max(c.g,c.b))<=.006) c=vec3(.15,.35,1.); }
  o_=vec4(clamp(c,0.,1.),1.);
}`;
/* selective edits: every mask adds its amounts, weighted, into four small maps that follow the original photo */
const MASK = HEAD + `uniform int u_ty; uniform vec4 u_p,u_val; uniform vec3 u_r; uniform vec2 u_iso; uniform float u_inv; uniform sampler2D u_t;
void main(){ float w=0.; vec2 x=v*u_iso; if(u_ty==0) w=texture(u_t,v).a; else if(u_ty==1){ vec2 a=u_p.xy*u_iso,d=u_p.zw*u_iso-a; w=1.-smoothstep(0.,1.,dot(x-a,d)/max(1e-6,dot(d,d))); }
 else { vec2 d=x-u_p.xy*u_iso; float c=cos(u_r.x),s=sin(u_r.x); d=vec2(d.x*c+d.y*s,-d.x*s+d.y*c)/max(u_p.zw,vec2(1e-4)); w=1.-smoothstep(1.-max(u_r.y,.01),1.,length(d)); }
 o_=u_val*mix(w,1.-w,u_inv); }`;
/* healing: copies from the source spot; "heal" also blends the colour difference measured around the rim across the patch */
const HEAL = HEAD + `uniform sampler2D u_t; uniform vec4 u_rg; uniform vec2 u_iso,u_off; uniform vec2 u_pt[32]; uniform vec2 u_bd[48]; uniform int u_np,u_nb; uniform float u_rad,u_fe,u_op,u_lod;
void main(){ vec2 uv=u_rg.xy+v*u_rg.zw,x=uv*u_iso; float d=1e9; for(int i=0;i<u_np;i++){ vec2 a=u_pt[i]*u_iso,b=u_pt[min(i+1,u_np-1)]*u_iso,ab=b-a; float t=clamp(dot(x-a,ab)/max(1e-9,dot(ab,ab)),0.,1.); d=min(d,length(x-a-ab*t)); }
 float w=(1.-smoothstep(u_rad*(1.-u_fe*.8)-1e-5,u_rad,d))*u_op; vec3 s=textureLod(u_t,uv+u_off,0.).rgb; vec3 k=vec3(0.); float n=0.;
 for(int i=0;i<u_nb;i++){ vec2 q=(u_bd[i]-uv)*u_iso; float g=1./(dot(q,q)+u_rad*u_rad*.004); k+=g*(textureLod(u_t,u_bd[i],u_lod).rgb-textureLod(u_t,u_bd[i]+u_off,u_lod).rgb); n+=g; } if(n>0.) s+=k/n;
 o_=vec4(mix(textureLod(u_t,uv,0.).rgb,clamp(s,0.,1.),w),1.); }`;
export const H2R = (h, s) => { const f = n => { const k = (n + h / 60) % 6; return 1 - s * Math.max(0, Math.min(1, k, 4 - k)); }; return [f(5), f(3), f(1)]; };

const PLAIN = JSON.stringify([fresh().curve, fresh().pc]);
/* points just outside a healing stroke */
export function rimOf(pts, r, iso, max = 48) {
  const X = pts.map(p => [p[0] * iso[0], p[1] * iso[1]]), R = r * 1.12, out = [], n = X.length > 1 ? 10 : 32; const seg = (q, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(q[0] - a[0] - dx * t, q[1] - a[1] - dy * t); };
  for (const c of X) for (let i = 0; i < n; i++) { const a = i / n * 6.2832, q = [c[0] + Math.cos(a) * R, c[1] + Math.sin(a) * R]; let d = 1e9; for (let j = 0; j < X.length; j++) d = Math.min(d, seg(q, X[j], X[Math.min(j + 1, X.length - 1)])); if (d > r * 1.05) out.push([q[0] / iso[0], q[1] / iso[1]]); }
  if (out.length <= max) return out; const k = out.length / max; return Array.from({ length: max }, (_, i) => out[Math.floor(i * k)]);
}
export class Engine {
  constructor() {
    this.cv = document.createElement('canvas'); this.cv.width = this.cv.height = 16;
    const gl = this.gl = this.cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl2');
    this.lost = false; this.src = new Map();
    this.cv.addEventListener('webglcontextlost', e => { e.preventDefault(); this.lost = true; });
    this.cv.addEventListener('webglcontextrestored', () => { this.lost = false; this.src.clear(); this.init(); this.onrestore?.(); });
    this.init();
  }
  init() {
    const gl = this.gl; this.float = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float'); this.max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const mk = fs => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(p, x); }
      gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); return { p, u: {} }; };
    this.main = mk(MAIN); this.prep = mk(PREP); this.blur = mk(BLUR); this.maskP = mk(MASK); this.healP = mk(HEAL); this.luts = new Map(); this.brush = new Map(); this.mk = null; this.mkKey = ''; this.dummy3 = this.tex3(1, new Float32Array(4)); this.blank = this.tex(gl.LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.fb = gl.createFramebuffer(); this.curve = this.tex(gl.LINEAR); this.curveKey = ''; this.htex = null;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }
  tex(f) { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; }
  tex3(n, data) { const gl = this.gl, t = gl.createTexture(); gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_3D, t); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_3D, k, gl.LINEAR); const f = data || this.float; gl.texImage3D(gl.TEXTURE_3D, 0, f ? gl.RGBA16F : gl.RGBA8, n, n, n, 0, gl.RGBA, data ? gl.FLOAT : f ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, data || null); gl.activeTexture(gl.TEXTURE0); return t; }
  /* a profile is a recipe baked once into a 33³ colour table */
  profile(id) {
    if (!id) return null; if (this.luts.has(id)) return this.luts.get(id); const d = this.findProfile?.(id); if (!d) return null; if (d.cube) { const t = this.tex3(33, d.cube); this.luts.set(id, t); return t; }
    const gl = this.gl, N = 33, t = this.tex3(N), e = norm(d.e); this.luts.set(id, t); e.pf.id = ''; const s = { t: this.blank, b1: this.blank, b2: this.blank }, p = { w: 100, h: 100 };
    for (let i = 0; i < N; i++) { this.setup(s, p, e, [0, 0, 1, 1], { lut: N, slice: i / (N - 1) }); gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, t, 0, i); gl.viewport(0, 0, N, N); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return t;
  }
  dropProfile(id) { const t = this.luts.get(id); if (t) { this.gl.deleteTexture(t); this.luts.delete(id); } }
  /* brush strokes are painted onto a canvas and only the new part is added while drawing */
  strokes(m, w, h) {
    const gl = this.gl; let r = this.brush.get(m.id); const S = m.st, same = r && r.w === w && r.h === h && r.done.length <= S.length && r.done.every((d, i) => S[i].i === d[0] && S[i].p.length >= d[1] && (i === r.done.length - 1 || S[i].p.length === d[1]));
    if (!same) { r ||= { cv: document.createElement('canvas'), t: this.tex(gl.LINEAR) }; r.w = w; r.h = h; r.cv.width = w; r.cv.height = h; r.done = []; r.carry = 0; r.dirty = true; this.brush.delete(m.id); this.brush.set(m.id, r); if (this.brush.size > 24) { const k = this.brush.keys().next().value; gl.deleteTexture(this.brush.get(k).t); this.brush.delete(k); } }
    const g = r.cv.getContext('2d'), L = Math.max(w, h);
    for (let i = Math.max(0, r.done.length - 1); i < S.length; i++) { const s = S[i], from = r.done[i]?.[1] || 0; if (from === s.p.length) continue; r.dirty = true; const rad = Math.max(.75, s.s * L), key = s.f; if (r.sk !== key) { r.sk = key; const c = r.stamp ||= document.createElement('canvas'); c.width = c.height = 128; const q = c.getContext('2d'), gr = q.createRadialGradient(64, 64, 0, 64, 64, 64), hard = 1 - s.f / 100; for (let k = 0; k <= 10; k++) { const t = k / 10, a = 1 - t; gr.addColorStop(Math.min(.999, hard * .98 + (1 - hard * .98) * t), `rgba(255,255,255,${(a * a * (3 - 2 * a)).toFixed(3)})`); } gr.addColorStop(1, 'rgba(255,255,255,0)'); q.fillStyle = gr; q.fillRect(0, 0, 128, 128); }
      g.globalCompositeOperation = s.e ? 'destination-out' : 'source-over'; g.globalAlpha = Math.min(1, s.l / 100 * (s.l > 99 ? 1 : .45)); const put = (x, y) => g.drawImage(r.stamp, x - rad, y - rad, rad * 2, rad * 2), gap = Math.max(.5, rad * .22);
      if (!from) { put(s.p[0] * w, s.p[1] * h); r.carry = 0; } for (let j = Math.max(2, from); j < s.p.length; j += 2) { const x0 = s.p[j - 2] * w, y0 = s.p[j - 1] * h, x1 = s.p[j] * w, y1 = s.p[j + 1] * h, d = Math.hypot(x1 - x0, y1 - y0); let t = gap - r.carry; for (; t <= d; t += gap) put(x0 + (x1 - x0) * t / d, y0 + (y1 - y0) * t / d); r.carry = d - (t - gap); }
      r.done[i] = [s.i, s.p.length]; }
    if (r.dirty) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, r.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, r.cv); r.dirty = false; } return r.t;
  }
  maps(p, e, show) {
    const gl = this.gl, on = e.masks.filter(m => m.on !== 0), key = JSON.stringify([p.w, p.h, on, show]); if (key === this.mkKey) return; const lim = this.maskSize || 1400, k = Math.min(1, lim / Math.max(p.w, p.h)), w = Math.max(1, Math.round(p.w * k)), h = Math.max(1, Math.round(p.h * k));
    if (!this.mk || this.mk.w !== w || this.mk.h !== h) { this.mk?.t.forEach(t => gl.deleteTexture(t)); this.mk = { w, h, t: [0, 1, 2, 3, 4].map(() => this.target(w, h, this.float)) }; } const P = this.maskP, L = Math.max(p.w, p.h), iso = [p.w / L, p.h / L];
    const tx = on.map(m => m.t === 'brush' ? this.strokes(m, w, h) : null); gl.useProgram(P.p); gl.uniform1f(this.loc(P, 'u_up'), 1); gl.uniform1i(this.loc(P, 'u_t'), 0); gl.uniform2f(this.loc(P, 'u_iso'), ...iso); gl.activeTexture(gl.TEXTURE0);
    const V = m => { const a = { ...LOCAL, ...m.a }, c = H2R(a.h, 1), l = .2126 * c[0] + .7152 * c[1] + .0722 * c[2], q = a.s / 100 * .34; return [[a.exp, a.con / 100, a.hi / 100, a.sh / 100], [a.wh / 100, a.bl / 100, a.cla / 100, a.deh / 100], [a.temp / 100, a.tint / 100, a.sat / 100, a.shp / 100], [...c.map(x => (x - l) * q), a.nr / 100]]; }, vals = on.map(V);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.clearColor(0, 0, 0, 0);
    for (let i = 0; i < 5; i++) { this.into(this.mk.t[i], w, h); gl.clear(gl.COLOR_BUFFER_BIT); on.forEach((m, n) => { if (i === 4 ? m.id !== show : vals[n][i].every(x => !x)) return; gl.bindTexture(gl.TEXTURE_2D, tx[n] || this.blank); gl.uniform1i(this.loc(P, 'u_ty'), { brush: 0, lin: 1, rad: 2 }[m.t]); gl.uniform4f(this.loc(P, 'u_p'), ...(m.g || [0, 0, 0, 0])); gl.uniform3f(this.loc(P, 'u_r'), m.r || 0, (m.f ?? 50) / 100, 0); gl.uniform1f(this.loc(P, 'u_inv'), m.inv ? 1 : 0); gl.uniform4f(this.loc(P, 'u_val'), ...(i === 4 ? [1, 1, 1, 1] : vals[n][i])); gl.drawArrays(gl.TRIANGLES, 0, 3); }); }
    gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null); this.mkKey = key;
  }
  /* healed copy of the original, rebuilt only from the first spot that changed */
  healed(s, p, e) {
    if (!e.heal.length) return s; const gl = this.gl, ids = e.heal.map(x => JSON.stringify(x)); let H = s.H; if (H && H.ids.length === ids.length && ids.every((x, i) => x === H.ids[i])) return H;
    const L = Math.max(s.w, s.h), iso = [s.w / L, s.h / L], P = this.healP; gl.activeTexture(gl.TEXTURE0); const keep = H && H.ids.length <= ids.length && H.ids.every((x, i) => x === ids[i]) ? H.ids.length : 0;
    if (!keep) { if (!H) { H = s.H = { t: this.tex(gl.LINEAR_MIPMAP_LINEAR), sc: s.sc, lin: s.lin }; gl.texImage2D(gl.TEXTURE_2D, 0, s.fmt[0], s.w, s.h, 0, gl.RGBA, s.fmt[1], null); } this.into(s.t, s.w, s.h); gl.bindTexture(gl.TEXTURE_2D, H.t); gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, s.w, s.h); gl.generateMipmap(gl.TEXTURE_2D); }
    for (const q of e.heal.slice(keep)) { const pts = []; const n = q.p.length / 2; for (let i = 0; i < Math.min(32, n); i++) { const j = Math.round(i * (n - 1) / Math.max(1, Math.min(32, n) - 1)) * 2; pts.push([q.p[j], q.p[j + 1]]); } const xs = pts.map(a => a[0]), ys = pts.map(a => a[1]), rx = q.r / iso[0], ry = q.r / iso[1], x0 = Math.max(0, Math.floor((Math.min(...xs) - rx) * s.w)), y0 = Math.max(0, Math.floor((Math.min(...ys) - ry) * s.h)), x1 = Math.min(s.w, Math.ceil((Math.max(...xs) + rx) * s.w)), y1 = Math.min(s.h, Math.ceil((Math.max(...ys) + ry) * s.h)), w = x1 - x0, h = y1 - y0; if (w < 1 || h < 1) continue;
      let B = q.m === 'clone' ? [] : rimOf(pts, q.r, iso); B = B.filter(b => b[0] >= 0 && b[1] >= 0 && b[0] <= 1 && b[1] <= 1 && b[0] + q.o[0] >= 0 && b[0] + q.o[0] <= 1 && b[1] + q.o[1] >= 0 && b[1] + q.o[1] <= 1); const tmp = this.tex(gl.LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, s.fmt[0], w, h, 0, gl.RGBA, s.fmt[1], null); this.into(tmp, w, h); gl.useProgram(P.p); const u = (n, ...a) => gl['uniform' + a.length + 'f'](this.loc(P, n), ...a);
      gl.bindTexture(gl.TEXTURE_2D, H.t); gl.uniform1i(this.loc(P, 'u_t'), 0); u('u_up', 1); u('u_rg', x0 / s.w, y0 / s.h, w / s.w, h / s.h); u('u_iso', ...iso); u('u_off', ...q.o); u('u_rad', q.r); u('u_fe', q.f / 100); u('u_op', q.a / 100); u('u_lod', Math.max(0, Math.log2(q.r * L / 7))); gl.uniform1i(this.loc(P, 'u_np'), pts.length); gl.uniform1i(this.loc(P, 'u_nb'), B.length); gl.uniform2fv(this.loc(P, 'u_pt'), pts.flat()); if (B.length) gl.uniform2fv(this.loc(P, 'u_bd'), B.flat()); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, x0, y0, 0, 0, w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteTexture(tmp); }
    gl.bindTexture(gl.TEXTURE_2D, H.t); gl.generateMipmap(gl.TEXTURE_2D); H.b1 && gl.deleteTexture(H.b1); H.b2 && gl.deleteTexture(H.b2); H.b1 = this.soft(H.t, s.w, s.h, 384, 7, s.sc); H.b2 = this.soft(H.t, s.w, s.h, 1024, 2.4, s.sc); gl.bindFramebuffer(gl.FRAMEBUFFER, null); H.ids = ids; return H;
  }
  loc(P, n) { return n in P.u ? P.u[n] : P.u[n] = this.gl.getUniformLocation(P.p, n); }
  target(w, h, f) { const gl = this.gl, t = this.tex(gl.LINEAR); f ? gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null) : gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); return t; }
  into(t, w, h) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.viewport(0, 0, w, h); }
  has(k) { return this.src.get(k); }
  soft(src, w, h, long, sig, sc = 1) { const gl = this.gl; const k = Math.min(1, long / Math.max(w, h)), W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k)), a = this.target(W, H, this.float), b = this.target(W, H, this.float);
      const go = (P, from, to, set) => { this.into(to, W, H); gl.useProgram(P.p); gl.uniform1f(this.loc(P, 'u_up'), 1); gl.uniform1i(this.loc(P, 'u_t'), 0); gl.bindTexture(gl.TEXTURE_2D, from); gl.uniform1f(this.loc(P, 'u_sc'), sc); set?.(P); gl.drawArrays(gl.TRIANGLES, 0, 3); };
      go(this.prep, src, a); const d = (x, y) => P => { gl.uniform2f(this.loc(P, 'u_d'), x, y); gl.uniform1f(this.loc(P, 'u_s'), sig); };
      go(this.blur, a, b, d(1 / W, 0)); go(this.blur, b, a, d(0, 1 / H)); gl.deleteTexture(b); return a; }
  /* upload a picture and prepare the soft copies that Clarity, Texture, Dehaze, Highlights and Shadows compare against */
  add(key, img, w, h, raw) {
    const gl = this.gl, s = { key, w, h, t: null, b1: null, b2: null, sc: raw?.sc || 1, lin: raw && !raw.flat ? 1 : 0, fmt: raw?.pack ? [gl.RGB10_A2, gl.UNSIGNED_INT_2_10_10_10_REV] : raw ? [gl.RGBA16F, gl.HALF_FLOAT] : [gl.RGBA8, gl.UNSIGNED_BYTE] };
    gl.activeTexture(gl.TEXTURE0); s.t = this.tex(gl.LINEAR_MIPMAP_LINEAR); raw ? gl.texImage2D(gl.TEXTURE_2D, 0, s.fmt[0], w, h, 0, gl.RGBA, s.fmt[1], img) : gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D);
    s.b1 = this.soft(s.t, w, h, 384, 7, s.sc); s.b2 = this.soft(s.t, w, h, 1024, 2.4, s.sc); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.src.set(key, s);
    const drop = (list, keep) => { while (list.length > keep) this.free(list.shift()); };
    const keys = [...this.src.keys()]; drop(keys.filter(k => k.endsWith(':f')), 1); drop(keys.filter(k => k.endsWith(':p')), 9);
    return s;
  }
  touch(k) { const s = this.src.get(k); if (s) { this.src.delete(k); this.src.set(k, s); } return s; }
  free(k) { const s = this.src.get(k); if (!s) return; for (const t of [s.t, s.b1, s.b2, s.H?.t, s.H?.b1, s.H?.b2]) if (t) this.gl.deleteTexture(t); this.src.delete(k); }
  setup(s, p, e, view, o) {
    const gl = this.gl, P = this.main, f = (n, x) => gl.uniform1f(this.loc(P, n), x), lut = o.before || o.lut ? null : this.profile(e.pf.id), mk = !o.lut && !o.before && (e.masks.some(m => m.on !== 0) || o.show); if (!o.lut && !o.before) s = this.healed(s, p, e); if (mk) this.maps(p, e, o.show || '');
    const Q = mk ? this.mk.t : [0, 0, 0, 0, 0].map(() => this.blank); [s.t, s.b1, s.b2, this.curve].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); }); gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_3D, lut || this.dummy3); Q.forEach((t, i) => { gl.activeTexture(gl.TEXTURE5 + i); gl.bindTexture(gl.TEXTURE_2D, t); }); gl.useProgram(P.p); f('u_up', 0); ['u_t', 'u_b1', 'u_b2', 'u_cv', 'u_l3', 'u_A', 'u_B', 'u_C', 'u_D', 'u_O'].forEach((n, i) => gl.uniform1i(this.loc(P, n), i));
    gl.uniform3fv(this.loc(P, 'u_oc'), this.oc || [.95, .12, .2]); f('u_pf', lut ? e.pf.a / 100 : 0); f('u_mk', mk ? 1 : 0); f('u_ov', o.show && o.overlay ? 1 : 0); f('u_lut', o.lut || 0); f('u_slice', o.slice || 0);
    const id = JSON.stringify([e.curve, e.pc]), plain = id === PLAIN;
    if (!plain && id !== this.curveKey) { const [m0, r, g, b] = ['m', 'r', 'g', 'b'].map(k => curveFn(e.curve[k])), rg = regionFn(e.pc), m = x => m0(rg(x)), d = new Float32Array(1024); for (let i = 0; i < 256; i++) { const x = m(i / 255); d.set([r(x), g(x), b(x), 1], i * 4); }
      gl.activeTexture(gl.TEXTURE3); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 1, 0, gl.RGBA, gl.FLOAT, d); this.curveKey = id; }
    const [W, H] = frame(p, e), a = e.ang * Math.PI / 180, k = e.crop, ow = W * k.w, oh = H * k.h, lm = Math.max(ow, oh);
    gl.uniform4f(this.loc(P, 'u_view'), ...view); gl.uniform4f(this.loc(P, 'u_crop'), k.x, k.y, k.w, k.h); gl.uniform4f(this.loc(P, 'u_m'), ...mat(e)); gl.uniform2f(this.loc(P, 'u_frame'), W, H); gl.uniform2f(this.loc(P, 'u_cs'), Math.cos(a), Math.sin(a));
    gl.uniformMatrix3fv(this.loc(P, 'u_G'), true, inv(forward(e))); f('u_bend', bendOf(e)); f('u_L', Math.max(W, H) / 2); f('u_lv', e.lens.on ? e.lens.v / 100 * .9 : 0); f('u_sc', o.lut ? 1 : s.sc || 1); f('u_lin', o.lut ? 0 : s.lin || 0); { const l = e.lens.on && e.lens.p, a = (e.lens.ad ?? 100) / 100, v = (e.lens.av ?? 100) / 100; f('u_lqa', l?.q ? a : 0); if (l?.q) gl.uniform1fv(this.loc(P, 'u_lq'), l.q); f('u_lga', l?.g ? v : 0); if (l?.g) gl.uniform3f(this.loc(P, 'u_lg'), ...l.g); const t = e.lens.p?.t; f('u_tc', t ? 1 : 0); if (t) { gl.uniform3f(this.loc(P, 'u_tr'), t[0], t[1], t[2]); gl.uniform3f(this.loc(P, 'u_tb'), t[3], t[4], t[5]); } } { const l = Math.max(p.w, p.h); gl.uniform2f(this.loc(P, 'u_iso'), p.w / l, p.h / l); } f('u_caon', e.ca.on ? 1 : 0); gl.uniform2f(this.loc(P, 'u_ca'), e.ca.r, e.ca.b); f('u_shr', e.shr / 10);
    gl.uniform2f(this.loc(P, 'u_px'), 1 / p.w, 1 / p.h); gl.uniform2f(this.loc(P, 'u_asp'), ow / lm, oh / lm);
    const t = e.temp / 100, n = e.tint / 100, wb = [2 ** (t * .5), 2 ** (-n * .3), 2 ** (-t * .5)], wl = .2126 * wb[0] + .7152 * wb[1] + .0722 * wb[2]; gl.uniform3f(this.loc(P, 'u_wb'), ...wb.map(x => x / wl));
    f('u_exp', e.exp); for (const q of ['con', 'hi', 'sh', 'wh', 'bl', 'tex', 'cla', 'deh', 'vib', 'sat', 'gbal', 'shpm', 'nr', 'nrc', 'vig', 'vmid', 'vfea', 'grn', 'grs', 'shp', 'shd', 'nrd', 'nrk', 'nrcd', 'nrcs', 'vrnd', 'vhi', 'grr']) f('u_' + q, e[q] / 100);
    if (s.lin && !o.lut && !o.before) { f('u_nrc', .22 + e.nrc / 100 * .78); f('u_shp', .2 + e.shp / 100); }   // RAW starts with light colour-noise clean-up and sharpening
    f('u_bw', e.bw ? 1 : 0); f('u_hasc', plain ? 0 : 1);
    const h = []; let any = 0; for (let i = 0; i < 8; i++) { h.push(e.hsl.h[i] / 100, (e.bw ? 0 : e.hsl.s[i] / 100), e.hsl.l[i] / 100); any ||= e.hsl.h[i] || e.hsl.s[i] || e.hsl.l[i]; }
    f('u_hash', any ? 1 : 0); gl.uniform3fv(this.loc(P, 'u_hsl'), h); gl.uniform1fv(this.loc(P, 'u_hue'), [...HUES, 360]);
    const G = ['gs', 'gm', 'gh']; f('u_hasg', G.some(q => e[q].s || e[q].l) ? 1 : 0);
    G.forEach((q, i) => { const c = H2R(e[q].h, 1), l = .2126 * c[0] + .7152 * c[1] + .0722 * c[2], amt = e[q].s / 100 * .3; gl.uniform3f(this.loc(P, 'u_g' + (i + 1)), ...c.map(x => (x - l) * amt)); }); gl.uniform3f(this.loc(P, 'u_gl'), e.gs.l / 100, e.gm.l / 100, e.gh.l / 100);
    f('u_clip', o.clip ? 1 : 0); f('u_raw', o.before ? 1 : 0);
  }
  /* draws into the hidden canvas (top-left w×h) and returns it; view = [x0, y0, width, height] of the finished picture */
  draw(s, p, e, w, h, view = [0, 0, 1, 1], o = {}) {
    const gl = this.gl, c = this.cv; if (c.width < w || c.height < h) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, h); }
    this.setup(s, p, e, view, o); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, c.height - h, w, h); gl.disable(gl.BLEND); gl.drawArrays(gl.TRIANGLES, 0, 3); return c;
  }
  pixels(s, p, e, w, h) {
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0); if (!this.htex || this.hw !== w || this.hh !== h) { if (this.htex) gl.deleteTexture(this.htex); this.htex = this.target(w, h); this.hw = w; this.hh = h; }
    this.setup(s, p, e, [0, 0, 1, 1], {}); this.into(this.htex, w, h); gl.drawArrays(gl.TRIANGLES, 0, 3); const d = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return d;
  }
}
