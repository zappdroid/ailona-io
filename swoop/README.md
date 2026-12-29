# SWOOP — browser agent (Chrome extension)

Talk to your browser: Swoop streams the current tab to the Gemini Live API (about 1 frame per second, plus your voice),
and acts in the page through a content script (click, type, select, scroll, point/teach).

- `extension/` — the Manifest V3 extension (side panel UI, `live.js` Gemini Live WebSocket client, `agent.js` prompt + tools + built-in recipes, `content.js` page helper, `background.js`).
- `build.py` — packs `extension/` into `sites/swoop/swoop-extension.zip`, the download on https://ailona.io/swoop/. **Run it after every change to the extension**, and bump `version` in `manifest.json`.

Beta notes
- The user's own Gemini API key is kept in `chrome.storage.local` and the extension connects straight to Google. Next step: ailona.io sign-in and short-lived Gemini tokens minted on the VPS so the key never reaches the browser.
- Default model: `gemini-3.8-live` (editable in Settings). A hidden `cfg.devWsUrl` in storage points the client at a mock server for tests.
- Safety: clicks on send/publish/pay/delete-type labels need the user's Allow; Esc twice or ■ stops; teach mode disables click/type.
- swoop.ailona.io is already in nginx; it needs a Traefik router in `deploy/docker-compose.yml` (then a redeploy with the env vars) to go live as a subdomain.
