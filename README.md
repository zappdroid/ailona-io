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

## LumaMonitor

Token monitoring for Claude Code and Codex (CLI + the Codex in the ChatGPT app), per task. It doesn't count tokens itself: both tools already emit an official OpenTelemetry usage feed, and LumaMonitor receives it.

- `services/monitor-api/` takes OTLP/HTTP logs at `/otlp/v1/logs` (JSON or protobuf, gzip ok), stores one row per model request in SQLite (`monitor-data` volume) and serves the dashboard API at `/api/monitor/`.
- `sites/lumamonitor/` is the dashboard: API-equivalent spend, plan-vs-API comparison, daily chart, tasks (one session = one task; rename, tag a client, merge, hide), CSV export, and hand-logged estimates for work that has no feed.
- One key protects intake and dashboard. Set `LUMAMONITOR_KEY` in the Hostinger project, or read the generated key from the `monitorapi` log (`generated key: lm_…`).
- Setup snippets for `~/.claude/settings.json` and `~/.codex/config.toml` are under **Connect tools** in the dashboard.
- Claude Code reports exact cost per request. Codex doesn't, so its cost comes from the price table in `defaults.json` (editable in Settings) and is marked `est`.

## Deploy

The VPS runs the compose project `ailona` (from `deploy/docker-compose.yml`). The `sync` container pulls `main` every 60 seconds, so **pushing to `main` deploys** within a minute. `nginx.conf` changes are picked up automatically too.

DNS (at GoDaddy): `ailona.io`, `www` and the four app subdomains need A records → the VPS IP. Traefik issues the HTTPS certificates through Let's Encrypt.
