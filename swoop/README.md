# SWOOP — browser agent (Chrome extension)

Talk to your browser: Swoop streams the current tab to the Gemini Live API (about 1 frame per second, plus your voice),
and acts in the page through a content script (click, type, select, scroll, point/teach).

- `extension/` — the Manifest V3 extension (side panel UI, `live.js` Gemini Live WebSocket client, `agent.js` prompt + tools + built-in recipes, `content.js` page helper, `background.js`).
- `build.py` — copies the panel's Help section into `sites/swoop/index.html` (between the HELP markers), and packs `extension/` into `sites/swoop/swoop-extension.zip`, the download on https://ailona.io/swoop/. **Run it after every change to the extension**, and bump `version` in `manifest.json`.

Beta notes
- The user's own Gemini API key is kept in `chrome.storage.local` and the extension connects straight to Google. Next step: ailona.io sign-in and short-lived Gemini tokens minted on the VPS so the key never reaches the browser.
- Default model: `gemini-3.8-live` (editable in Settings). A hidden `cfg.devWsUrl` in storage points the client at a mock server for tests.
- Safety: clicks on send/publish/pay/delete-type labels need the user's Allow; Esc twice or ■ stops; teach mode disables click/type.
- swoop.ailona.io is already in nginx; it needs a Traefik router in `deploy/docker-compose.yml` (then a redeploy with the env vars) to go live as a subdomain.

v0.2 (2026-12-30)
- Visible Swoop cursor (Deliberate / Balanced / Fast), overlay color themes, teaching rings with notes.
- One "Do it" mode that guides or acts from how you ask; strict "Teach me" mode.
- "Own window": Swoop works in its own Chrome window with a live preview in the panel (keep it partly visible; Chrome doesn't paint covered/minimized windows). "Bring here" moves the tab into your window.
- ■ stops the task and keeps the session; ⏻ / Esc twice on the page ends it; Esc in the panel stops the task; Ctrl/⌘+D toggles voice/typing.
- Reviews: 3-second cancellable countdown for send/publish/post/submit/book (or always ask), Allow for pay/buy/delete/transfer. Never types passwords.
- Waits for loads + DOM to settle instead of fixed sleeps; `dismiss_popups` closes banners with Reject/Close, never Accept.
- "Show me once" recording → recipe (passwords never recorded); safe-start recipes.
- Custom instructions; cost meter (session + today, optional $/min), auto-pause after silence, ask-to-continue after N minutes; reconnects keep the conversation (clientContent context).
- Test hook: `window.__swoopSetWindow(id)` in the panel points it at another window (used by the Playwright tests with the mock Live server).

v0.2.1 (2026-12-30)
- Global talk shortcut `toggle-mic` (Ctrl+Shift+9 / ⌘+Shift+9, `"global": true`): background relays it to the panel over a `panel` port; if the panel is closed it opens it (`chrome.sidePanel.open`) and turns the mic on when the panel connects. Test hook: `self.__swoopCommand('toggle-mic')` in the service worker.
- Chimes when the mic opens/closes (setting "Play a sound…").
- No silence pause while a task is running in Swoop's own window (`taskActive`, cleared by task_done / Stop / 2 min without tools).
- Page messages (`userActive`, `exit`) only count from Swoop's own tab (`glowTabId`).
