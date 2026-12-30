# ailona.io

![ailona.io neural header](media/header-preview.jpg)

One repo for the whole ailona.io suite.

| Brand | What | URL | Folder |
|---|---|---|---|
| **AILONA** | Parent technology brand (home menu) | https://ailona.io | `sites/home` |
| **LumaPixel** | Image tools | https://lumapixel.ailona.io | `sites/lumapixel` |
| **LumaRoom** | Photo library and developing | https://ailona.io/lumaroom/ | `sites/lumaroom` |
| **LumaPixRoom** (trial) | LumaRoom and LumaPixel in one window | https://ailona.io/lumapixroom/ after merge | `sites/lumapixroom` |
| **LumaMotion** | Video tools | https://lumamotion.ailona.io | `sites/lumamotion` |
| **LumaPDF** | PDF tools | https://lumapdf.ailona.io | `sites/lumapdf` |
| **LumaMonitor** | Token monitoring | https://lumamonitor.ailona.io | `sites/lumamonitor` |

Every app also answers on the parent domain as a path (`ailona.io/lumapixel/` and so on), which helps while a subdomain's DNS record is missing.

## Layout

```
sites/
  home/          neural-network header + tool menu (canvas, no dependencies)
  lumapixel/     app folders: each is a static site root for now
  lumaroom/
  lumamotion/
  lumapdf/
  lumamonitor/
  shared/        assets served on every host at /_shared/ (fonts)
services/
  pdf-api/       LumaPDF server tools (container `pdfapi`)
  motion-api/    LumaMotion renders and speech to text (container `motionapi`)
deploy/
  docker-compose.yml   Hostinger VPS project (git sync + nginx behind Traefik)
  nginx.conf           host → folder routing
media/                 header renders (MP4 loop, preview still)
```

## Home header

`sites/home/index.html` is a self-contained canvas scene. The aqua nodes are the tool buttons. Hovering one makes the network pump like a heartbeat and shows the tool's name.
Edit the `TOOLS` list at the top of the script to rename tools, change subtitles or links.

Render mode: `index.html?capture=1` exposes `window.__frame(t)`, which draws a deterministic 1920×1080 frame (16 s seamless loop, 4 s per tool) for exporting video or GIF.

## Deploy

The VPS runs the compose project `ailona` (from `deploy/docker-compose.yml`). The `sync` container pulls `main` every 60 seconds, so **pushing to `main` deploys** within a minute. `nginx.conf` changes are picked up automatically too.

DNS (at GoDaddy): `ailona.io`, `www` and the four app subdomains need A records → the VPS IP. Traefik issues the HTTPS certificates through Let's Encrypt.

Changes to `deploy/docker-compose.yml` itself (such as a new container) are the exception: the VPS project must be updated with the new file in Hostinger, then redeployed.

## LumaPixRoom

`sites/lumapixroom` joins the two apps without changing either. `python3 deploy/build-lumapixroom.py` reads `sites/lumaroom` and `sites/lumapixel` and writes the combined app; run it again after either one changes. If a hook no longer fits, the script stops and names it. Written by hand: `js/pixel.js` (the bridge) and `css/pixel.css`. The big libraries are shared from the two apps' `vendor` folders. The library is separate from LumaRoom's (IndexedDB `lumapixroom`).

## LumaRoom

`sites/lumaroom` is the photo library and developer. It runs entirely in the browser: originals, previews and edits are stored in IndexedDB on the visitor's device and nothing is uploaded. Edits are a recipe kept beside the original, applied by a WebGL 2 shader.

| File | Does |
|---|---|
| `js/app.js` | library, develop panels, crop, compare, survey, shortcuts |
| `js/gl.js` | the develop engine: edit defaults, crop geometry, shaders |
| `js/exif.js` | camera data, the JPEG preview inside RAW files, metadata written on export |
| `js/tools.js` | healing brush, brush, gradients, guides on the photo |
| `js/upright.js` | finds straight lines and solves perspective, measures colour fringing |
| `js/profiles.js` | profiles and the `.cube` reader |
| `js/faces.js` | face finding and grouping, on the device (`vendor/faces`, MIT) |
| `js/export.js` | full-size export, watermark, ZIP, `.xmp` settings files, web gallery |
| `js/presets.js` | built-in presets and the Lightroom `.xmp` reader |
| `js/db.js` | browser storage |

HEIC opens through `vendor/heic-to.js` (LGPL-3.0) where the browser can't read it. Videos are sorted and played, not edited.

RAW files are developed from the sensor data with LibRaw (`js/raw.js`, `vendor/libraw`, the same build LumaPixel uses). The original file is kept untouched; edits work on 16-bit data and export as JPEG, PNG or WebP.

Lens corrections (`js/lenses.js`) use the open Lensfun database, converted by `deploy/build-lenses.py`. The data is CC BY-SA 3.0; keep `vendor/lensfun/LICENSE` with it.

## LumaMotion

`sites/lumamotion` is the video editor. Editing happens on the device (WebGL preview). It is private: sign-in is by emailed code, sessions last 7 days, and videos and projects are stored on the VPS (Docker volume `motion-data`) so they open on any signed-in device.

| File | Does |
|---|---|
| `js/core.js` | project, undo, saving, timeline edits, what shows at time t, colour maths, captions |
| `js/media.js` | importing, thumbnails, waveforms, silence detection, LUTs |
| `js/engine.js` | preview, playback, text drawing |
| `js/timeline.js` | the timeline canvas |
| `js/cloud.js` | sign-in, background uploads, project sync |
| `js/export.js` | server render, captions, browser recording |
| `js/prompt.js` | reads typed requests (English and Spanish) into edit steps; `RUN` in `app.js` carries them out |
| `js/menus.js` | the menu bar itself; the items are listed in `defs()` in `app.js` |
| `js/extras.js` | deeper menu commands: nesting, sync, match frame, guides, history, scopes, workspaces, custom shortcuts |
| `js/app.js` | panels, inspector, shortcuts |

`services/motion-api/render.py` repeats the rules in `core.js` (`layersAt`, `kfval`) and the shader in `engine.js`. Change them together, or exports stop matching the preview.
Finished renders are deleted after 3 hours; saved videos stay until their project is deleted. One job runs at a time.

One private setting lives in the Hostinger project's environment, never in this repo: `LM_ALLOWED` (who may sign in, comma separated). Pass it again whenever the compose project is redeployed.

Sign-in codes are sent by the VPS itself as `login@ailona.io` (`mailer.py`). The domain's DNS at GoDaddy needs the TXT records the service prints in its log at start.

After each start the service tests itself (a 1080p render and a spoken sentence). Results: https://lumamotion.ailona.io/api/motion/health
