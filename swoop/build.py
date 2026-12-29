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
print(f'Built {out.relative_to(here.parent)} (v{version}, {out.stat().st_size // 1024} KB)')
