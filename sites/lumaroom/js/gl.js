/* Lumaroom develop engine: one WebGL2 context renders every view, thumbnail and export from the untouched original plus the edit recipe. */
export const HUES = [0, 30, 60, 120, 180, 225, 270, 315];
const z8 = () => [0, 0, 0, 0, 0, 0, 0, 0], line = () => [[0, 0], [1, 1]];
export const fresh = () => ({ temp: 0, tint: 0, exp: 0, con: 0, hi: 0, sh: 0, wh: 0, bl: 0, tex: 0, cla: 0, deh: 0, vib: 0, sat: 0, bw: 0,
  curve: { m: line(), r: line(), g: line(), b: line() }, hsl: { h: z8(), s: z8(), l: z8() },
  gs: { h: 0, s: 0, l: 0 }, gm: { h: 0, s: 0, l: 0 }, gh: { h: 0, s: 0, l: 0 }, gbal: 0,
  shp: 0, shpm: 0, nr: 0, nrc: 0, vig: 0, vmid: 50, vfea: 50, grn: 0, grs: 25,
  crop: { x: 0, y: 0, w: 1, h: 1 }, ang: 0, rot: 0, fx: 0, fy: 0 });
export const GEO = ['crop', 'ang', 'rot', 'fx', 'fy'];
export const clone = o => JSON.parse(JSON.stringify(o));
export const norm = e => ({ ...fresh(), ...(e ? clone(e) : {}) });
export const edited = e => !!e && JSON.stringify(norm(e)) !== JSON.stringify(fresh());

/* ---------- geometry ---------- */
export const frame = (p, e) => e.rot % 2 ? [p.h, p.w] : [p.w, p.h];
export function outSize(p, e) { const [W, H] = frame(p, e); return [Math.max(1, Math.round(W * e.crop.w)), Math.max(1, Math.round(H * e.crop.h))]; }
function mat(e) { let [a, b, c, d] = [1, 0, 0, 1];                       // source = M · output (centred coordinates)
  for (let i = 0; i < (e.rot % 4 + 4) % 4; i++) [a, b, c, d] = [c, d, -a, -b];
  const f = e.fx ? -1 : 1, g = e.fy ? -1 : 1; return [a * f, b * g, c * f, d * g]; }
/* position in the finished picture (0..1) → position in the original (0..1) */
export function toSource(p, e, u, v) {
  const [W, H] = frame(p, e), a = e.ang * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const x = (e.crop.x + u * e.crop.w - .5) * W, y = (e.crop.y + v * e.crop.h - .5) * H;
  const X = (x * c + y * s) / W, Y = (-x * s + y * c) / H, m = mat(e);
  return [m[0] * X + m[1] * Y + .5, m[2] * X + m[3] * Y + .5];
}
export function cropOk(p, e, k = e.crop) {
  return [[0, 0], [1, 0], [0, 1], [1, 1]].every(([u, v]) => toSource(p, { ...e, crop: k }, u, v).every(t => t > -.0006 && t < 1.0006)) && k.w > .02 && k.h > .02;
}
export function fitCrop(p, e) {
  if (cropOk(p, e)) return e;
  const k = e.crop; let cx = k.x + k.w / 2, cy = k.y + k.h / 2;
  const at = (s, x, y) => ({ x: x - k.w * s / 2, y: y - k.h * s / 2, w: k.w * s, h: k.h * s });
  if (!cropOk(p, e, at(Math.max(.1, .025 / Math.min(k.w, k.h)), cx, cy))) cx = cy = .5;
  let lo = .02, hi = 1; for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; cropOk(p, e, at(m, cx, cy)) ? lo = m : hi = m; }
  e.crop = at(lo, cx, cy); return e;
}
export function turn(e, cw) { const k = e.crop, one = !!e.fx !== !!e.fy;
  e.rot = (e.rot + ((cw ? 1 : -1) * (one ? -1 : 1)) + 4) % 4;
  e.crop = cw ? { x: 1 - k.y - k.h, y: k.x, w: k.h, h: k.w } : { x: k.y, y: 1 - k.x - k.w, w: k.h, h: k.w }; return e; }
export function flip(e, horizontal) { e.ang = -e.ang || 0; if (horizontal) { e.fx = e.fx ? 0 : 1; e.crop.x = 1 - e.crop.x - e.crop.w; } else { e.fy = e.fy ? 0 : 1; e.crop.y = 1 - e.crop.y - e.crop.h; } return e; }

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

/* ---------- shaders ---------- */
const VS = `#version 300 es
in vec2 a; out vec2 v; uniform float u_up; void main(){ v=vec2(a.x*.5+.5, u_up>0. ? a.y*.5+.5 : .5-a.y*.5); gl_Position=vec4(a,0.,1.); }`;
const HEAD = `#version 300 es
precision highp float; precision highp sampler2D; in vec2 v; out vec4 o_; const vec3 LW=vec3(.2126,.7152,.0722);`;
const PREP = HEAD + `uniform sampler2D u_t; void main(){ vec3 c=texture(u_t,v).rgb; o_=vec4(dot(c,LW),min(c.r,min(c.g,c.b)),0.,1.); }`;
const BLUR = HEAD + `uniform sampler2D u_t; uniform vec2 u_d; uniform float u_s; void main(){ vec4 s=vec4(0.); float w=0.; for(int i=-14;i<=14;i++){ float f=float(i),g=exp(-f*f/(2.*u_s*u_s)); s+=texture(u_t,v+u_d*f)*g; w+=g; } o_=s/w; }`;
const MAIN = HEAD + `
uniform sampler2D u_t,u_b1,u_b2,u_cv;
uniform vec4 u_view,u_crop,u_m; uniform vec2 u_frame,u_cs,u_px,u_asp;
uniform vec3 u_wb; uniform float u_exp,u_con,u_hi,u_sh,u_wh,u_bl,u_tex,u_cla,u_deh,u_vib,u_sat,u_bw,u_hasc,u_hash;
uniform vec3 u_hsl[8]; uniform float u_hue[9]; uniform vec3 u_g1,u_g2,u_g3,u_gl; uniform float u_gbal,u_hasg;
uniform float u_shp,u_shpm,u_nr,u_nrc,u_vig,u_vmid,u_vfea,u_grn,u_grs,u_clip,u_raw;
vec3 lin(vec3 c){ return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)); }
vec3 enc(vec3 c){ c=max(c,0.); return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)); }
float L(vec3 c){ return dot(c,LW); }
/* exposure with a highlight shoulder: white stays white, bright detail rolls off instead of clipping */
vec3 expo(vec3 c){ if(u_exp==0.) return c; float g=exp2(u_exp); vec3 x=enc(lin(c)*g); if(g<1.) return x;
  float vm=enc(vec3(g)).r,k=.62,m=(vm-k)/(1.-k); vec3 t=max((x-k)/(vm-k),0.); return mix(x,k+(1.-k)*m*t/(1.+(m-1.)*t),step(k,x)); }
vec3 hsl(vec3 c){ float a=max(c.r,max(c.g,c.b)),b=min(c.r,min(c.g,c.b)),d=a-b,h=0.; if(d>1e-5){ if(a==c.r) h=mod((c.g-c.b)/d,6.); else if(a==c.g) h=(c.b-c.r)/d+2.; else h=(c.r-c.g)/d+4.; } return vec3(h*60.,a>0.?d/a:0.,a); }
vec3 rgb(vec3 h){ vec3 k=mod(vec3(5.,3.,1.)+h.x/60.,6.); return h.z-h.z*h.y*clamp(min(k,4.-k),0.,1.); }
float hash(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
void main(){
  vec2 o=u_view.xy+v*u_view.zw;
  if(o.x<0.||o.y<0.||o.x>1.||o.y>1.){ o_=vec4(0.); return; }
  vec2 p=(u_crop.xy+o*u_crop.zw-.5)*u_frame; p=vec2(p.x*u_cs.x+p.y*u_cs.y,-p.x*u_cs.y+p.y*u_cs.x)/u_frame;
  vec2 uv=vec2(u_m.x*p.x+u_m.y*p.y,u_m.z*p.x+u_m.w*p.y)+.5;
  vec2 fw=fwidth(uv);
  if(uv.x<-.0008||uv.y<-.0008||uv.x>1.0008||uv.y>1.0008){ o_=vec4(0.); return; }
  vec3 c=texture(u_t,uv,-.4).rgb;
  if(u_raw>0.){ o_=vec4(c,1.); return; }
  vec2 px=max(u_px,fw*.7);
  if(u_nr>0.||u_nrc>0.){ float l0=L(c),wl=0.,wc=0.,sl=0.; vec3 sc=vec3(0.); float r=.012+u_nr*.1;
    for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ vec2 d=vec2(x,y); vec3 s=texture(u_t,uv+d*px).rgb; float l=L(s),g=exp(-dot(d,d)*.22),q=g*exp(-(l-l0)*(l-l0)/(2.*r*r)); sl+=l*q; wl+=q;
      vec3 s2=texture(u_t,uv+d*px*2.5).rgb; float l2=L(s2),q2=g*exp(-(l2-l0)*(l2-l0)/.03); sc+=(s2-l2)*q2; wc+=q2; }
    float nl=mix(l0,sl/wl,min(1.,u_nr*1.6)); vec3 nc=mix(c-l0,sc/wc,u_nrc); c=clamp(nl+nc,0.,1.); }
  if(u_shp>0.){ float l0=L(c),b=0.; b+=L(texture(u_t,uv+px*vec2(1,0)).rgb)+L(texture(u_t,uv-px*vec2(1,0)).rgb)+L(texture(u_t,uv+px*vec2(0,1)).rgb)+L(texture(u_t,uv-px*vec2(0,1)).rgb);
    b+=.7*(L(texture(u_t,uv+px).rgb)+L(texture(u_t,uv-px).rgb)+L(texture(u_t,uv+px*vec2(1,-1)).rgb)+L(texture(u_t,uv+px*vec2(-1,1)).rgb)); b=(b+l0)/7.8;
    float d=l0-b,e=mix(1.,smoothstep(.01,.09,abs(d)),u_shpm); c=clamp(c+clamp(d*u_shp*2.2*e,-.16,.16),0.,1.); }
  vec3 b1=texture(u_b1,uv).rgb; float b2=texture(u_b2,uv).r;
  c=enc(lin(c)*u_wb); c=expo(c);
  float lb=expo(vec3(b1.r)).r, ls=expo(vec3(b2)).r;
  if(u_deh!=0.){ float A=.96; if(u_deh>0.){ float t=1.-u_deh*.82*min(1.,expo(vec3(b1.g)).r/A); t=max(t,.18); c=(c-A*(1.-t))/t; float g=L(c); c=g+(c-g)*(1.+.12*u_deh); } else { float a=-u_deh*.5; c=mix(c,vec3(.86),a*(.45+.55*lb)); } c=max(c,0.); }
  float l=L(c), m=clamp(mix(lb,l,.4),0.,1.);
  if(u_sh!=0.) c*=exp2(u_sh*(u_sh>0.?1.05:.9)*pow(1.-smoothstep(0.,.62,m),1.3)*smoothstep(-.02,.12,l+.03));
  if(u_hi!=0.) c*=exp2(u_hi*(u_hi>0.?.45:.62)*smoothstep(.38,1.,m));
  if(u_wh!=0.) c*=1.+u_wh*.3*smoothstep(.3,1.,L(c));
  if(u_bl!=0.) c+=u_bl*.14*(1.-smoothstep(0.,.45,L(c)));
  if(u_cla!=0.){ float d=l-lb; c*=1.+clamp(u_cla*.75*d*(1.-pow(abs(2.*l-1.),3.)),-.35,.45)/max(l,.12); }
  if(u_tex!=0.){ float d=l-ls; c*=1.+clamp(u_tex*1.1*d,-.25,.3)/max(l,.15); }
  c=clamp(c,0.,1.);
  if(u_con>0.) c=mix(c,c*c*(3.-2.*c),u_con*.85); else if(u_con<0.) c=mix(c,.46+(c-.46)*.45,-u_con*.8);
  if(u_hasc>0.){ vec3 q=c*(255./256.)+.5/256.; c=vec3(texture(u_cv,vec2(q.r,.5)).r,texture(u_cv,vec2(q.g,.5)).g,texture(u_cv,vec2(q.b,.5)).b); }
  if(u_hash>0.){ vec3 h=hsl(c); vec3 a=vec3(0.); for(int i=0;i<8;i++){ float x=h.x; if(x>=u_hue[i]&&x<u_hue[i+1]){ float t=(x-u_hue[i])/(u_hue[i+1]-u_hue[i]); t=t*t*(3.-2.*t); a=mix(u_hsl[i],u_hsl[int(mod(float(i+1),8.))],t); } }
    float k=smoothstep(.02,.22,h.y); h.x=mod(h.x+a.x*32.*k+360.,360.); h.y=clamp(h.y*(1.+a.y),0.,1.); vec3 n=rgb(h); float l0=L(c),l1=L(n); n*=l1>.001?mix(1.,l0/l1,.55):1.; n*=exp2(a.z*(u_bw>0.?1.5:.9)*k*mix(h.y,1.,.35)); c=clamp(n,0.,1.); }
  if(u_bw>0.) c=vec3(L(c));
  else { float g=L(c),s=hsl(c).y; if(u_vib!=0.){ float skin=1.-.5*smoothstep(35.,0.,abs(hsl(c).x-22.)); c=g+(c-g)*max(0.,1.+u_vib*(u_vib>0.?(1.-s)*(1.-s)*1.5*skin:.75*(1.-s*.5))); } if(u_sat!=0.) c=g+(c-g)*(1.+u_sat*(u_sat>0.?1.1:1.)); c=clamp(c,0.,1.); }
  if(u_hasg>0.){ float g=L(c),b=u_gbal*.25; float ws=1.-smoothstep(0.,.55-b,g),wh=smoothstep(.45-b,1.,g),wm=1.-ws-wh; wm=max(wm,0.);
    c+=(u_g1*ws+u_g2*wm+u_g3*wh)*(.35+.65*(1.-abs(2.*g-1.))); c*=1.+u_gl.x*ws*.6+u_gl.y*wm*.5+u_gl.z*wh*.4; if(u_gl.x>0.) c+=u_gl.x*ws*.08; c=clamp(c,0.,1.); }
  if(u_vig!=0.){ float d=length((o-.5)*1.41421*mix(vec2(1.),u_asp,.35)),f=.08+u_vfea*.6,mid=.25+u_vmid*.75,w=smoothstep(mid-f*.6,mid+f*.8,d); c=u_vig<0.?c*(1.+u_vig*w*.92):mix(c,vec3(1.),u_vig*w*.85); }
  if(u_grn>0.){ vec2 q=o*u_asp*mix(1900.,620.,u_grs); float n=noise(q)+.6*noise(q*2.1+7.)-.8; float g=L(c); c+=n*u_grn*.32*(.35+.65*(1.-pow(abs(2.*g-1.),2.))); }
  c=clamp(c,0.,1.); c+=(hash(gl_FragCoord.xy)-.5)/255.;
  if(u_clip>0.){ if(max(c.r,max(c.g,c.b))>=.996) c=vec3(1.,.18,.18); else if(max(c.r,max(c.g,c.b))<=.006) c=vec3(.15,.35,1.); }
  o_=vec4(clamp(c,0.,1.),1.);
}`;
const H2R = (h, s) => { const f = n => { const k = (n + h / 60) % 6; return 1 - s * Math.max(0, Math.min(1, k, 4 - k)); }; return [f(5), f(3), f(1)]; };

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
    this.main = mk(MAIN); this.prep = mk(PREP); this.blur = mk(BLUR);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.fb = gl.createFramebuffer(); this.curve = this.tex(gl.LINEAR); this.curveKey = ''; this.htex = null;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }
  tex(f) { const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, f], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; }
  loc(P, n) { return n in P.u ? P.u[n] : P.u[n] = this.gl.getUniformLocation(P.p, n); }
  target(w, h, f) { const gl = this.gl, t = this.tex(gl.LINEAR); f ? gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null) : gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); return t; }
  into(t, w, h) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.viewport(0, 0, w, h); }
  has(k) { return this.src.get(k); }
  /* upload a picture and prepare the soft copies that Clarity, Texture, Dehaze, Highlights and Shadows compare against */
  add(key, img, w, h) {
    const gl = this.gl, s = { key, w, h, t: null, b1: null, b2: null };
    gl.activeTexture(gl.TEXTURE0); s.t = this.tex(gl.LINEAR_MIPMAP_LINEAR); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D);
    const soft = (long, sig) => { const k = Math.min(1, long / Math.max(w, h)), W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k)), a = this.target(W, H, this.float), b = this.target(W, H, this.float);
      const go = (P, from, to, set) => { this.into(to, W, H); gl.useProgram(P.p); gl.uniform1f(this.loc(P, 'u_up'), 1); gl.uniform1i(this.loc(P, 'u_t'), 0); gl.bindTexture(gl.TEXTURE_2D, from); set?.(P); gl.drawArrays(gl.TRIANGLES, 0, 3); };
      go(this.prep, s.t, a); const d = (x, y) => P => { gl.uniform2f(this.loc(P, 'u_d'), x, y); gl.uniform1f(this.loc(P, 'u_s'), sig); };
      go(this.blur, a, b, d(1 / W, 0)); go(this.blur, b, a, d(0, 1 / H)); gl.deleteTexture(b); return a; };
    s.b1 = soft(384, 7); s.b2 = soft(1024, 2.4); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.src.set(key, s);
    const drop = (list, keep) => { while (list.length > keep) this.free(list.shift()); };
    const keys = [...this.src.keys()]; drop(keys.filter(k => k.endsWith(':f')), 1); drop(keys.filter(k => k.endsWith(':p')), 9);
    return s;
  }
  touch(k) { const s = this.src.get(k); if (s) { this.src.delete(k); this.src.set(k, s); } return s; }
  free(k) { const s = this.src.get(k); if (!s) return; for (const t of [s.t, s.b1, s.b2]) this.gl.deleteTexture(t); this.src.delete(k); }
  setup(s, p, e, view, o) {
    const gl = this.gl, P = this.main, f = (n, x) => gl.uniform1f(this.loc(P, n), x); gl.useProgram(P.p); f('u_up', 0);
    [s.t, s.b1, s.b2, this.curve].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); }); ['u_t', 'u_b1', 'u_b2', 'u_cv'].forEach((n, i) => gl.uniform1i(this.loc(P, n), i));
    const id = JSON.stringify(e.curve), plain = id === JSON.stringify(fresh().curve);
    if (!plain && id !== this.curveKey) { const [m, r, g, b] = ['m', 'r', 'g', 'b'].map(k => curveFn(e.curve[k])), d = new Float32Array(1024); for (let i = 0; i < 256; i++) { const x = m(i / 255); d.set([r(x), g(x), b(x), 1], i * 4); }
      gl.activeTexture(gl.TEXTURE3); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 1, 0, gl.RGBA, gl.FLOAT, d); this.curveKey = id; }
    const [W, H] = frame(p, e), a = e.ang * Math.PI / 180, k = e.crop, ow = W * k.w, oh = H * k.h, lm = Math.max(ow, oh);
    gl.uniform4f(this.loc(P, 'u_view'), ...view); gl.uniform4f(this.loc(P, 'u_crop'), k.x, k.y, k.w, k.h); gl.uniform4f(this.loc(P, 'u_m'), ...mat(e)); gl.uniform2f(this.loc(P, 'u_frame'), W, H); gl.uniform2f(this.loc(P, 'u_cs'), Math.cos(a), Math.sin(a));
    gl.uniform2f(this.loc(P, 'u_px'), 1 / p.w, 1 / p.h); gl.uniform2f(this.loc(P, 'u_asp'), ow / lm, oh / lm);
    const t = e.temp / 100, n = e.tint / 100, wb = [2 ** (t * .5), 2 ** (-n * .3), 2 ** (-t * .5)], wl = .2126 * wb[0] + .7152 * wb[1] + .0722 * wb[2]; gl.uniform3f(this.loc(P, 'u_wb'), ...wb.map(x => x / wl));
    f('u_exp', e.exp); for (const q of ['con', 'hi', 'sh', 'wh', 'bl', 'tex', 'cla', 'deh', 'vib', 'sat', 'gbal', 'shpm', 'nr', 'nrc', 'vig', 'vmid', 'vfea', 'grn', 'grs', 'shp']) f('u_' + q, e[q] / 100);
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
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, c.height - h, w, h); gl.disable(gl.BLEND); this.setup(s, p, e, view, o); gl.drawArrays(gl.TRIANGLES, 0, 3); return c;
  }
  pixels(s, p, e, w, h) {
    const gl = this.gl; gl.activeTexture(gl.TEXTURE0); if (!this.htex || this.hw !== w || this.hh !== h) { if (this.htex) gl.deleteTexture(this.htex); this.htex = this.target(w, h); this.hw = w; this.hh = h; }
    this.into(this.htex, w, h); this.setup(s, p, e, [0, 0, 1, 1], {}); gl.drawArrays(gl.TRIANGLES, 0, 3); const d = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return d;
  }
}
