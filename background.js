/*
 * Filmstrip Viewer: background service worker.
 *
 * When a local image is opened from outside Chrome (say, double-clicked in the file
 * manager), the content script asks for it to be shown in its own viewer window:
 * a window without tabs or toolbar. That window remembers its size and position.
 */
const IDS = 'viewerWindowIds';     // windows we opened (session storage)
const BOUNDS = 'viewerWindow';     // last size/position or { state: 'maximized' }

async function viewerIds() {
  return (await chrome.storage.session.get(IDS))[IDS] || [];
}

async function openViewerWindow(msg, tab) {
  const from = await chrome.windows.get(tab.windowId);
  if (from.type === 'popup') return { moved: false };       // already in a viewer window
  const saved = (await chrome.storage.local.get(BOUNDS))[BOUNDS];
  const opts = { url: msg.url, type: 'popup', focused: true };
  if (saved && saved.state === 'maximized') {
    opts.state = 'maximized';
  } else if (saved && saved.width && saved.height) {
    Object.assign(opts, { left: saved.left, top: saved.top, width: saved.width, height: saved.height });
  } else if (msg.screen && msg.screen.w && msg.screen.h) {
    const s = msg.screen;                                   // first time: 85% of the screen, centred
    const width = Math.round(Math.min(s.w * 0.85, 1800));
    const height = Math.round(Math.min(s.h * 0.88, 1200));
    Object.assign(opts, {
      width, height,
      left: Math.round((s.l || 0) + (s.w - width) / 2),
      top: Math.round((s.t || 0) + (s.h - height) / 2),
    });
  }
  const win = await chrome.windows.create(opts);
  const ids = await viewerIds();
  ids.push(win.id);
  await chrome.storage.session.set({ [IDS]: ids.slice(-100) });
  return { moved: true };
}

// The Trash helper (trash-helper.py) is a native messaging host; only extension
// contexts may talk to it, so content scripts go through here.
const TRASH_HELPER = 'com.filmstrip_viewer.trash';
const ALLOWED_OPS = new Set(['ping', 'trash', 'restore', 'delete']);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'fsv-native' || !sender.tab || sender.id !== chrome.runtime.id) return undefined;
  const p = msg.payload || {};
  if (!ALLOWED_OPS.has(p.op)) {
    sendResponse({ ok: false, error: 'unknown request' });
    return undefined;
  }
  chrome.runtime.sendNativeMessage(TRASH_HELPER, { op: p.op, path: p.path, trashName: p.trashName })
    .then((res) => sendResponse(res || { ok: false, error: 'The Trash helper gave no answer.' }))
    .catch((err) => {
      const text = String((err && err.message) || err);
      // "not found" / "forbidden": the helper isn't installed (or not for this extension ID)
      sendResponse({ ok: false, missing: /not found|forbidden/i.test(text), error: text });
    });
  return true;
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'fsv-open-window' || !sender.tab) return undefined;
  (async () => {
    let res = { moved: false };
    try {
      res = await openViewerWindow(msg, sender.tab);
    } catch (err) {
      res = { moved: false, error: String(err && err.message || err) };
    }
    sendResponse(res);
    // close the tab the image first opened in (its window closes too if it was the only tab)
    if (res.moved) setTimeout(() => { chrome.tabs.remove(sender.tab.id).catch(() => {}); }, 60);
  })();
  return true;                                              // we answer asynchronously
});

chrome.windows.onBoundsChanged.addListener(async (win) => {
  if (!(await viewerIds()).includes(win.id)) return;
  const w = await chrome.windows.get(win.id).catch(() => null);
  if (!w || w.state === 'fullscreen' || w.state === 'minimized') return;
  const value = w.state === 'maximized'
    ? { state: 'maximized' }
    : { left: w.left, top: w.top, width: w.width, height: w.height };
  await chrome.storage.local.set({ [BOUNDS]: value });
});

chrome.windows.onRemoved.addListener(async (id) => {
  const ids = await viewerIds();
  if (ids.includes(id)) await chrome.storage.session.set({ [IDS]: ids.filter((x) => x !== id) });
});
