// Swoop service worker: makes the toolbar icon (and Alt+S) open the side panel.
// Everything else runs in the side panel, which has the same extension powers.
const openOnClick = () => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
chrome.runtime.onInstalled.addListener(openOnClick);
chrome.runtime.onStartup.addListener(openOnClick);
