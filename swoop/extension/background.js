// Swoop service worker: opens the side panel and does the things only the
// extension background can do (screenshots of the tab, navigation, injecting
// the page helper into tabs that were open before Swoop was installed).

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

async function activeTab() {
  let [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true, windowType: 'normal' });
  if (!tab) [tab] = await chrome.tabs.query({ active: true, windowType: 'normal' });
  return tab;
}

const BLOCKED = /^(chrome|edge|about|chrome-extension|devtools|view-source):/i;

// Send a message to the page helper; inject it first if the tab predates the install.
async function toPage(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch (e) {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return await chrome.tabs.sendMessage(tabId, msg);
  }
}

function waitForLoad(tabId, timeout = 15000) {
  return new Promise(resolve => {
    const done = () => { chrome.tabs.onUpdated.removeListener(fn); clearTimeout(t); resolve(); };
    const fn = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, timeout);
    chrome.tabs.onUpdated.addListener(fn);
  });
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.to !== 'bg') return false;
  (async () => {
    const tab = await activeTab();
    if (!tab) return { ok: false, error: 'No active tab' };
    const url = tab.url || '';
    switch (msg.type) {
      case 'tabInfo':
        return { ok: true, title: tab.title, url, blocked: BLOCKED.test(url) };
      case 'capture': {
        if (BLOCKED.test(url)) return { ok: false, error: 'Swoop cannot see browser settings pages. Open a normal website.' };
        const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: msg.quality || 55 });
        return { ok: true, dataUrl, url, title: tab.title };
      }
      case 'open': {
        let target = String(msg.url || '').trim();
        if (!/^https?:\/\//i.test(target)) target = 'https://' + target;
        await chrome.tabs.update(tab.id, { url: target });
        await waitForLoad(tab.id);
        return { ok: true, url: target };
      }
      case 'back':
        await chrome.tabs.goBack(tab.id).catch(() => {});
        await waitForLoad(tab.id, 8000);
        return { ok: true };
      case 'page': {
        if (BLOCKED.test(url)) return { ok: false, error: 'Swoop cannot act on browser settings pages. Open a normal website.' };
        return await toPage(tab.id, msg.payload);
      }
      default:
        return { ok: false, error: 'Unknown request ' + msg.type };
    }
  })().then(reply, err => reply({ ok: false, error: String(err && err.message || err) }));
  return true; // async reply
});
