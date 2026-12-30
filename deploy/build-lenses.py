#!/usr/bin/env python3
"""Turns the Lensfun database into one small file for LumaRoom.
Get the .xml files from the lensfun project (or `pip download lensfunpy`, folder db_files), then:
python3 deploy/build-lenses.py path/to/db_files"""
import glob, json, sys, xml.etree.ElementTree as E
n = lambda v: float(f'{float(v):.5g}') if v is not None else 0
text = lambda e, t: next((x.text.strip() for x in e.findall(t) if not x.get('lang') and x.text), '') or next((x.text.strip() for x in e.findall(t) if x.text), '')
lenses, cams, mounts = [], [], {}
for f in sorted(glob.glob(sys.argv[1] + '/*.xml')):
    r = E.parse(f).getroot()
    for m in r.findall('mount'): mounts[text(m, 'name')] = [c.text for c in m.findall('compat')]
    for c in r.findall('camera'): cams.append([text(c, 'maker'), text(c, 'model'), text(c, 'mount'), n(c.findtext('cropfactor'))])
    for l in r.findall('lens'):
        ar = l.findtext('aspect-ratio') or '1.5'; ar = float(ar.split(':')[0]) / float(ar.split(':')[1]) if ':' in ar else float(ar)
        D, V, T = [], {}, []
        for d in l.iter('distortion'):
            g = lambda k, z='0': float(d.get(k, z)); m = d.get('model')
            q = [1 - g('a') - g('b') - g('c'), g('c'), g('b'), g('a')] if m == 'ptlens' else [1 - g('k1'), 0, g('k1')] if m == 'poly3' else [1, 0, g('k1'), 0, g('k2')] if m == 'poly5' else None
            if q: D.append([n(d.get('focal'))] + [n(x) for x in q])
        for d in l.iter('vignetting'):
            if d.get('model') != 'pa': continue
            k = (n(d.get('focal')), n(d.get('aperture'))); z = float(d.get('distance', 1000))
            if k not in V or z > V[k][0]: V[k] = (z, [n(d.get(x, 0)) for x in ('k1', 'k2', 'k3')])
        for d in l.iter('tca'):
            if d.get('model') == 'linear': T.append([n(d.get('focal')), n(d.get('kr', 1)), 0, 0, n(d.get('kb', 1)), 0, 0])
            else: T.append([n(d.get('focal'))] + [n(d.get(a, b)) for a, b in (('vr', 1), ('cr', 0), ('br', 0), ('vb', 1), ('cb', 0), ('bb', 0))])
        if D or V or T: lenses.append([text(l, 'maker'), text(l, 'model'), [m.text for m in l.findall('mount')], n(l.findtext('cropfactor') or 1), n(ar), sorted(D), sorted([*k, *v[1]] for k, v in V.items()), sorted(T), (l.findtext('type') or '')[:1]])
out = 'sites/lumaroom/vendor/lensfun/lenses.js'
open(out, 'w').write('/* Lens calibration data from the Lensfun project (https://lensfun.github.io), CC BY-SA 3.0. Made by deploy/build-lenses.py. */\nexport default ' + json.dumps({'lenses': lenses, 'cams': cams, 'mounts': mounts}, ensure_ascii=False, separators=(',', ':')) + ';\n')
print(len(lenses), 'lenses,', len(cams), 'cameras')
