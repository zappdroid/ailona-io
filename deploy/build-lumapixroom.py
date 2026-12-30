#!/usr/bin/env python3
"""LumaPixRoom = LumaRoom + LumaPixel in one window.  This script reads both apps and writes sites/lumapixroom/.
It never writes to sites/lumaroom or sites/lumapixel.  Run it again after either app changes:  python3 deploy/build-lumapixroom.py

Written by hand (not touched here): js/pixel.js, css/pixel.css.  Everything else in sites/lumapixroom/ is generated.
If an app changed so much that a hook no longer fits, the script stops and names the hook."""
import os, re, sys, time
R, P, O = 'sites/lumaroom', 'sites/lumapixel', 'sites/lumapixroom'
V = time.strftime('%Y%m%d%H%M')
rd = lambda f: open(f, encoding='utf-8').read()
def wr(f, s): os.makedirs(os.path.dirname(f), exist_ok=True); open(f, 'w', encoding='utf-8').write(s)
def sub(s, name, old, new, n=1):
    if s.count(old) != n: sys.exit(f'Hook "{name}" fits {s.count(old)} times, expected {n}. Nothing more was written.')
    return s.replace(old, new)
stamp = lambda s: re.sub(r'(\.(?:js|css))\?v=\d+', rf'\1?v={V}', s)

# ---------- LumaRoom side ----------
js = {f: rd(f'{R}/js/{f}') for f in sorted(os.listdir(f'{R}/js')) if f.endswith('.js')}
js = {f: s.replace("'../vendor/", "'../../lumaroom/vendor/") for f, s in js.items()}           # one shared copy of the big libraries
js['db.js'] = sub(js['db.js'], 'own storage', "open('lumaroom', 1)", "open('lumapixroom', 1)")  # its own library, apart from LumaRoom's
js['export.js'] = sub(js['export.js'], 'downloads', 'export function save(blob, name) {', "export function save(blob, name) { if (window.DL) { window.DL.save({ filename: name, data: blob }).catch(e => console.warn('save', e)); return; }")
a = js['app.js']
a = sub(a, 'import', "import * as lenses from", "import { pixel } from './pixel.js?v=0';\nimport * as lenses from")
a = sub(a, 'more menu', "menu([['develop', 'Open in Develop'],", "menu([['develop', 'Open in Develop'], cur() && !cur().video && ['topixel', cur().psd ? 'Open layers in LumaPixel' : 'Edit in LumaPixel'],")
a = sub(a, 'bar button', """+ `<span class="end"><button class="ib" data-act="more\"""", """+ `<span class="end">${p.video || ['compare', 'survey', 'people'].includes(S.mode) ? '' : `<button class="ghost sm topx" data-act="topixel" title="Edit in LumaPixel (Ctrl+E)">${ic('stack')}Edit in Pixel</button>`}<button class="ib" data-act="more\"""")
a = sub(a, 'actions', "const A = {\n", """const PX = pixel({ $, S, K, P, cur, db, uid, toast, fail, dialog, esc, key, urls, touch, source, persist, flat, shrink, norm, outSize, saveK, all, queueThumb, get R() { return R; }, setE: () => { E = cur() ? norm(cur().edits) : null; }, opened: () => S.mod === 'develop' && opened() });
const A = {
  topixel: () => PX.edit(cur()), pixel: () => PX.show(), pxsave: () => PX.save(),
""")
a = sub(a, 'library tab', "library: () => setMode('grid'), develop,", "library: () => { PX.hide(); setMode('grid'); }, develop: () => { PX.hide(); develop(); },")
a = sub(a, 'keys', "document.addEventListener('keydown', e => {\n  const t = e.target; if (dlg.open) return;", "document.addEventListener('keydown', e => {\n  const t = e.target; if (dlg.open) return; if (PX.on) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); PX.save(); } return; } if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'e') { e.preventDefault(); return PX.edit(cur()); }")
a = sub(a, 'remove layers', "['files', p.src + ':o'], ['previews', p.src],", "['files', p.src + ':o'], ['files', p.src + ':psd'], ['previews', p.src],")
a = sub(a, 'help', "['D', 'Develop'],", "['D', 'Develop'], ['Ctrl E', 'Edit in LumaPixel'],")
a = a.replace('LUMA<i>•</i>ROOM', 'LUMA<i>•</i>PIX<i>•</i>ROOM').replace('LumaRoom’s copy', 'LumaPixRoom’s copy').replace('stay in LumaRoom', 'stay in LumaPixRoom')
js['app.js'] = a
for f, s in js.items(): wr(f'{O}/js/{f}', stamp(s))
wr(f'{O}/js/pixel.js', stamp(rd(f'{O}/js/pixel.js')))
wr(f'{O}/css/app.css', rd(f'{R}/css/app.css'))

h = rd(f'{R}/index.html')
h = h.replace('LumaRoom — photo library and developing', 'LumaPixRoom — library, developing and layers').replace('LumaRoom by ailona.io', 'LumaPixRoom by ailona.io').replace('ailona.io/lumaroom/', 'ailona.io/lumapixroom/').replace('LUMA<i>•</i>ROOM', 'LUMA<i>•</i>PIX<i>•</i>ROOM')
h = sub(h, 'css', '<link rel="stylesheet" href="css/app.css', '<meta name="robots" content="noindex">\n<link rel="stylesheet" href="css/pixel.css?v=0">\n<link rel="stylesheet" href="css/app.css')
h = sub(h, 'tab', '<button data-act="develop">Develop</button></nav>', '<button data-act="develop">Develop</button><button data-act="pixel">Pixel</button></nav>\n  <span id="pxs" class="muted" hidden></span>')
h = sub(h, 'save button', '<button class="ghost" data-act="import">', '<button class="primary" data-act="pxsave" title="Save to the library (Ctrl+S)"><span class="hide-m">Save to Room</span><span class="only-m">Save</span></button>\n  <button class="ghost" data-act="import">')
h = sub(h, 'panel', '<footer id="strip"', '<section id="pix" hidden aria-label="LumaPixel"><div id="pxw"></div></section>\n<footer id="strip"')
wr(f'{O}/index.html', stamp(h))

# ---------- LumaPixel side: the same file plus a small hook at the end ----------
p = rd(f'{P}/index.html')
p = sub(p, 'vendor path', "new URL('vendor/'+f,location.href)", "new URL('../lumapixel/vendor/'+f,location.href)")
p = p.replace("location.href='https://ailona.io'", "parent.location.href='https://ailona.io'").replace('class="logo" href="https://ailona.io"', 'class="logo" target="_top" href="https://ailona.io"')
p = sub(p, 'canonical', '<link rel="canonical" href="https://lumapixel.ailona.io/">', '<meta name="robots" content="noindex">')
p = sub(p, 'save menu', "['Save','Ctrl+S',()=>save()", "['Save to Room','Ctrl+S',()=>save()")
HOOK = """
/* ---- LumaPixRoom hook (added by deploy/build-lumapixroom.py) ---- */
{const H=window.parent!==window&&parent.PIXHOST;if(H){let own=0;const nd=newDoc,ol=openLayers;
newDoc=function(){if(!own)H.other();return nd.apply(this,arguments)};openLayers=function(){if(!own)H.other();return ol.apply(this,arguments)};
save=()=>H.save();if(H.DL)DL=H.DL;
const shown=()=>{renderLayers();buildOpts();updInfo();req()};
requestAnimationFrame(()=>requestAnimationFrame(()=>H.ready({
 open(bmp,name){own=1;try{newDoc(bmp.width,bmp.height,null,name,bmp,'Photo')}finally{own=0}shown()},
 async layers(buf,name){own=1;try{await importPSD(buf,name)}finally{own=0}DOCDIRTY=false;shown()},
 flat:()=>clone(compose()),psd:()=>exportPSD(),clean(){DOCDIRTY=false},blank(){own=1;try{newDoc(1920,1080,null,'Untitled',null,'Layer 1')}finally{own=0}shown()},
 get dirty(){return DOCDIRTY},get name(){return S.name},
 get layered(){return S.layers.length>1||S.layers.some(L=>L.m||L.sf&&L.sf.list.length||(L.op??100)<100)}})))}}
"""
p = sub(p, 'phone styles', '</head>', '<style>/* LumaPixRoom, phones only: no overlapping labels in the narrow bars */@media(max-width:820px){#docname,#opt .mh,#sth{display:none!important}#menus,#menus>*,#pnbtn,#status>*{flex:none!important}#menubar #pnbtn{position:sticky;right:0;margin-left:auto;background:var(--pn)}}</style></head>')
i = p.rfind('}\n</script></body></html>')
if i < 0: sys.exit('Hook "end of LumaPixel" does not fit.')
wr(f'{O}/pixel.html', p[:i] + HOOK.lstrip('\n') + p[i:])
print(f'LumaPixRoom {V}: written to {O}')
