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
