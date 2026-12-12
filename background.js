/*
 * Filmstrip Viewer: background service worker.
 *
 * - Opens images that were opened from outside Chrome (say, double-clicked in the file
 *   manager) in a viewer window of their own, which remembers its size and position.
 * - Passes the folder pages' requests on to the background reader (reader.html, which
 *   reads metadata, makes thumbnails and decodes RAW/HEIC files) and to the helper
 *   program (trash-helper.py, which changes files), after checking who is asking.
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

// ------------------------------------------------------- who is asking
/** The folder URL of the folder page a message came from, or null. */
function senderFolder(sender) {
  if (!sender || !sender.tab || sender.id !== chrome.runtime.id || !sender.url) return null;
  const url = sender.url.split('#')[0].split('?')[0];
  return url.startsWith('file:///') && url.endsWith('/') ? url : null;
}

function pathOf(folderUrl) {
  try {
    return decodeURIComponent(new URL(folderUrl).pathname).replace(/\/+$/, '') || '/';
  } catch (e) {
    return null;
  }
}

const okName = (n) => typeof n === 'string' && n.length > 0 && n.length < 1024 && !n.includes('/') && !n.includes('\0') &&
  n !== '.' && n !== '..';
const KINDS = new Set(['image', 'raw', 'heic', 'video']);

// --------------------------------------------------------------- helper
// The helper (trash-helper.py) is a native messaging host; only extension contexts
// may talk to it, so content scripts go through here.
const HELPER = 'com.filmstrip_viewer.trash';
const HELPER_OPS = new Set([
  'ping', 'trash', 'restore', 'delete', 'rename', 'move', 'copy', 'moveBack', 'mkdir', 'listdir', 'rotate', 'reveal',
]);
const FIELDS = ['path', 'paths', 'trashName', 'trashNames', 'items', 'dest', 'onConflict', 'pairs', 'dir', 'name', 'hidden', 'turns'];

/** Ops that change files may only name files directly inside the page's own folder. */
function inFolder(p, dir) {
  if (typeof p !== 'string' || !p.startsWith('/')) return false;
  const i = p.lastIndexOf('/');
  return (i === 0 ? '/' : p.slice(0, i)) === dir && okName(p.slice(i + 1));
}

function helperAllowed(p, dir) {
  const all = (list, test) => Array.isArray(list) && list.length > 0 && list.length <= 5000 && list.every(test);
  switch (p.op) {
    case 'ping': case 'listdir': case 'mkdir': return true;
    case 'restore': return p.trashName !== undefined || all(p.trashNames, okName);
    case 'trash': case 'delete': case 'rotate': case 'move': case 'copy':
      return p.path !== undefined ? inFolder(p.path, dir) : all(p.paths, (x) => inFolder(x, dir));
    case 'reveal': return inFolder(p.path, dir);
    case 'rename': return all(p.items, (it) => it && inFolder(it.path, dir));
    case 'moveBack': return all(p.pairs, (it) => it && inFolder(it.to, dir));
    default: return false;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'fsv-native') return undefined;
  const folder = senderFolder(sender);
  const p = msg.payload || {};
  const dir = folder && pathOf(folder);
  if (!dir || !HELPER_OPS.has(p.op) || !helperAllowed(p, dir)) {
    sendResponse({ ok: false, error: 'request not allowed' });
    return undefined;
  }
  const payload = { op: p.op };
  for (const k of FIELDS) if (p[k] !== undefined) payload[k] = p[k];
  chrome.runtime.sendNativeMessage(HELPER, payload)
    .then((res) => {
      if (res && res.ok && p.op === 'ping') {
        chrome.storage.session.set({ fsvEnv: { cacheHome: res.cacheHome, home: res.home, helper: res.version } });
      }
      sendResponse(res || { ok: false, error: 'The helper gave no answer.' });
    })
    .catch((err) => {
      const text = String((err && err.message) || err);
      // "not found" / "forbidden": the helper isn't installed (or not for this extension ID)
      sendResponse({ ok: false, missing: /not found|forbidden/i.test(text), error: text });
    });
  return true;
});

// --------------------------------------------------------------- reader
const READER = 'reader.html?role=offscreen';
let creating = null;

async function hasReader() {
  if (chrome.runtime.getContexts) {
    const found = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    return found.length > 0;
  }
  return chrome.offscreen.hasDocument();
}

async function ensureReader() {
  if (await hasReader()) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: READER,
      reasons: ['BLOBS', 'WORKERS'],
      justification: 'Reads photo metadata and makes thumbnails for local folders',
    }).catch((err) => {
      if (!/single offscreen|only a single|already/i.test(String(err && err.message))) throw err;
    }).finally(() => { creating = null; });
  }
  await creating;
}

async function env() {
  const saved = (await chrome.storage.session.get('fsvEnv')).fsvEnv;
  if (saved) return saved;
  let e = { helper: 0 };
  try {
    const r = await chrome.runtime.sendNativeMessage(HELPER, { op: 'ping' });
    if (r && r.ok) e = { cacheHome: r.cacheHome, home: r.home, helper: r.version };
  } catch (err) { /* no helper: the reader guesses */ }
  await chrome.storage.session.set({ fsvEnv: e });
  return e;
}

const FOLDER_OPS = new Set(['thumbs', 'dates', 'info', 'full', 'rekey']);
const ANY_OPS = new Set(['stats', 'clear', 'ping']);

function cleanFile(f) {
  if (!f || !okName(f.name)) return null;
  return {
    name: f.name,
    size: Math.max(0, Number(f.size) || 0),
    mtime: Math.max(0, Number(f.mtime) || 0),
    kind: KINDS.has(f.kind) ? f.kind : 'image',
  };
}

function readerRequest(msg, folder) {
  const op = msg.op;
  if (!FOLDER_OPS.has(op) && !ANY_OPS.has(op)) return null;
  const out = { type: 'fsv-reader', op };
  if (!FOLDER_OPS.has(op)) return out;
  if (msg.folder !== folder) return null;                 // only the page's own folder
  out.folder = folder;
  if (msg.files !== undefined) {
    if (!Array.isArray(msg.files) || msg.files.length > 1000) return null;
    out.files = msg.files.map(cleanFile);
    if (out.files.some((f) => !f)) return null;
  }
  if (msg.file !== undefined) {
    out.file = cleanFile(msg.file);
    if (!out.file) return null;
  }
  if (op === 'thumbs') {
    out.make = !!msg.make;
    out.reply = msg.reply !== false;
    out.xdg = msg.xdg !== false;
    out.priority = Math.max(0, Math.min(9, Number(msg.priority) || 0));
  }
  if (op === 'rekey') {
    if (!Array.isArray(msg.renames)) return null;
    out.renames = msg.renames.filter((r) => r && okName(r.from) && okName(r.to)).slice(0, 5000)
      .map((r) => ({ from: r.from, to: r.to, size: Number(r.size) || 0, mtime: Number(r.mtime) || 0 }));
  }
  return out;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'fsv-read') return undefined;
  const folder = senderFolder(sender);
  const req = folder && readerRequest(msg, folder);
  if (!req) {
    sendResponse({ error: 'request not allowed' });
    return undefined;
  }
  (async () => {
    try {
      await ensureReader();
      req.env = await env();
      sendResponse((await chrome.runtime.sendMessage(req)) || { error: 'the reader gave no answer' });
    } catch (err) {
      sendResponse({ error: String((err && err.message) || err) });
    }
  })();
  return true;
});

// ------------------------------------------------------------- windows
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
