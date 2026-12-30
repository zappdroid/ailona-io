// Swoop service worker: opens the side panel from the toolbar icon (Alt+S) and
// handles the global "talk" shortcut (Ctrl+Shift+9 / ⌘+Shift+9), which works
// even when Chrome isn't the active app.
const openOnClick = () => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
chrome.runtime.onInstalled.addListener(openOnClick);
chrome.runtime.onStartup.addListener(openOnClick);

let panel = null;          // port to the open side panel
let panelWindowId = null;  // window the panel was last open in
let pendingMic = false;    // shortcut pressed while the panel was closed

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'panel') return;
  panel = port;
  port.onMessage.addListener(m => { if (m && m.windowId) panelWindowId = m.windowId; });
  port.onDisconnect.addListener(() => { if (panel === port) panel = null; });
  if (pendingMic) { pendingMic = false; port.postMessage({ type: 'toggleMic', fromShortcut: true }); }
});

function command(name, tab) {
  if (name !== 'toggle-mic') return;
  if (panel) { panel.postMessage({ type: 'toggleMic', fromShortcut: true }); return; }
  // Panel closed: open it (a keyboard shortcut counts as a user gesture), then turn the mic on.
  const windowId = (tab && tab.windowId) || panelWindowId;
  pendingMic = true;
  if (windowId) chrome.sidePanel.open({ windowId }).catch(() => { pendingMic = false; });
  else chrome.windows.getLastFocused().then(w => chrome.sidePanel.open({ windowId: w.id })).catch(() => { pendingMic = false; });
}
chrome.commands.onCommand.addListener(command);
self.__swoopCommand = command; // test hook
