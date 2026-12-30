#!/usr/bin/env python3
"""Packs swoop/extension into sites/swoop/swoop-extension.zip (the download on ailona.io/swoop/).
Run after any change to the extension:  python3 swoop/build.py"""
import json, pathlib, zipfile, shutil

here = pathlib.Path(__file__).resolve().parent
ext = here / 'extension'
site = here.parent / 'sites' / 'swoop'
out = site / 'swoop-extension.zip'
version = json.loads((ext / 'manifest.json').read_text())['version']

with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in sorted(ext.rglob('*')):
        if f.is_file() and not f.name.startswith('.'):
            info = zipfile.ZipInfo('swoop-extension/' + f.relative_to(ext).as_posix(), date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, f.read_bytes())
shutil.copyfile(ext / 'icons' / 'icon128.png', site / 'icon128.png')

# Copy the panel's Help section into the website page so both always match.
import re
panel = (ext / 'sidepanel.html').read_text()
help_html = re.search(r'<aside id="help"[^>]*>.*?</div>(.*?)</aside>', panel, re.S).group(1).strip()
page = site / 'index.html'
html = page.read_text()
html = re.sub(r'(<!--HELP-START-->).*?(<!--HELP-END-->)', lambda m: m.group(1) + '\n' + help_html + '\n' + m.group(2), html, flags=re.S)
html = re.sub(r'Version \d+\.\d+\.\d+ ·', f'Version {version} ·', html)
page.write_text(html)
print(f'Built {out.relative_to(here.parent)} (v{version}, {out.stat().st_size // 1024} KB)')
