#!/usr/bin/env python3
"""Stamp a new release version on every LumaPDF, LumaMotion and LumaRoom script/style URL and the shared menu files,
so browsers always load one consistent set after a deploy.  Run before committing:  python3 deploy/bump-version.py"""
import glob, re, time
V = time.strftime('%Y%m%d%H%M')
root = 'sites'
n = 0
for f in glob.glob(f'{root}/lumapdf/js/*.js') + glob.glob(f'{root}/lumamotion/js/*.js') + glob.glob(f'{root}/lumaroom/js/*.js'):
    s = open(f).read()
    t = re.sub(r"""((?:from\s+|import\()['"]\.{1,2}/[^'"?]+\.js)(\?v=[^'"]*)?(['"])""", rf"\g<1>?v={V}\3", s)
    if t != s: open(f, 'w').write(t); n += 1
for f in glob.glob(f'{root}/**/index.html', recursive=True):
    s = open(f).read()
    t = re.sub(r'/_shared/nav\.(css|js)(\?v=[^"]*)?"', rf'/_shared/nav.\1?v={V}"', s)
    t = re.sub(r'/_shared/google\.js(\?v=[^"]*)?"', rf'/_shared/google.js?v={V}"', t)
    t = re.sub(r'(href="(?:\.\./)?css/(?:app|esign)\.css|src="(?:\.\./)?js/(?:app|signpage)\.js)(\?v=[^"]*)?"', rf'\1?v={V}"', t)
    if t != s: open(f, 'w').write(t); n += 1
print(f'version {V}: {n} files stamped')
