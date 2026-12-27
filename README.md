# ailona.io

![ailona.io neural header](media/header-preview.jpg)

One repo for the whole ailona.io suite.

| Brand | What | URL | Folder |
|---|---|---|---|
| **AILONA** | Parent technology brand (home menu) | https://ailona.io | `sites/home` |
| **LumaPixel** | Image tools | https://lumapixel.ailona.io | `sites/lumapixel` |
| **LumaMotion** | Video tools | https://lumamotion.ailona.io | `sites/lumamotion` |
| **LumaPDF** | PDF tools | https://lumapdf.ailona.io | `sites/lumapdf` |
| **LumaMonitor** | Token monitoring | https://lumamonitor.ailona.io | `sites/lumamonitor` |

Every app also answers on the parent domain as a path (`ailona.io/lumapixel/` and so on), which helps while a subdomain's DNS record is missing.

## Layout

```
sites/
  home/          neural-network header + tool menu (canvas, no dependencies)
  lumapixel/     app folders: each is a static site root for now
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

## LumaMotion

`sites/lumamotion` is the video editor. Everything is edited on the visitor's device (WebGL preview, files kept in the browser's own storage). The server is used for two things: final renders and automatic captions.

| File | Does |
|---|---|
| `js/core.js` | project, undo, saving, timeline edits, what shows at time t, colour maths, captions |
| `js/media.js` | importing, thumbnails, waveforms, silence detection, LUTs |
| `js/engine.js` | preview, playback, text drawing |
| `js/timeline.js` | the timeline canvas |
| `js/export.js` | uploads, server render, captions, browser recording |
| `js/prompt.js` | reads typed requests (English and Spanish) into edit steps; `RUN` in `app.js` carries them out |
| `js/app.js` | panels, inspector, shortcuts |

`services/motion-api/render.py` repeats the rules in `core.js` (`layersAt`, `kfval`) and the shader in `engine.js`. Change them together, or exports stop matching the preview.
Uploads and renders are deleted after 3 hours. One job runs at a time; each visitor can queue two.

After each start the service tests itself (a 1080p render and a spoken sentence). Results: https://lumamotion.ailona.io/api/motion/health
