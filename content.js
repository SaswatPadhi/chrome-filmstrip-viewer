/*
 * Filmstrip Viewer for Local Folders
 *
 * Turns Chrome's file:// folder listings into a thumbnail grid and adds an
 * image viewer with a filmstrip along the bottom, loosely modelled on the
 * classic gThumb browser/viewer split. Everything runs locally in the page.
 */
(() => {
  'use strict';
  if (location.protocol !== 'file:' || window.__filmstripViewer) return;
  window.__filmstripViewer = true;

  // ------------------------------------------------------------------ helpers
  const IMAGE_EXT = new Set([                  // pictures Chrome shows by itself
    'jpg', 'jpeg', 'jpe', 'jfif', 'pjpeg', 'pjp', 'png', 'apng', 'gif',
    'webp', 'avif', 'bmp', 'ico', 'cur', 'svg', 'jxl',
  ]);
  const RAW_EXT = new Set([                    // shown through their embedded JPEG preview
    'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng', 'raf', 'orf', 'rw2',
    'rwl', 'pef', 'srw', 'x3f', '3fr', 'erf', 'kdc', 'dcr', 'mrw', 'mef', 'mos', 'iiq',
  ]);
  const HEIC_EXT = new Set(['heic', 'heif', 'hif']);           // decoded by the background reader
  const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv']);
  const JPEG_EXT = new Set(['jpg', 'jpeg', 'jpe', 'jfif', 'pjpeg', 'pjp']);
  const extOf = (name) => {
    const i = name.lastIndexOf('.');
    return i > 0 ? name.slice(i + 1).toLowerCase() : '';
  };
  const kindOf = (name) => {
    const x = extOf(name);
    if (IMAGE_EXT.has(x)) return 'image';
    if (RAW_EXT.has(x)) return 'raw';
    if (HEIC_EXT.has(x)) return 'heic';
    if (VIDEO_EXT.has(x)) return 'video';
    return null;
  };
  const safeDecode = (s) => {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const viewHash = (name) => '#view=' + encodeURIComponent(name);

  function hashParams() {
    const out = {};
    for (const part of location.hash.replace(/^#/, '').split('&')) {
      if (!part) continue;
      const i = part.indexOf('=');
      out[i < 0 ? part : part.slice(0, i)] = i < 0 ? '' : safeDecode(part.slice(i + 1));
    }
    return out;
  }

  // ----------------------------------------------------------------- settings
  const DEFAULTS = {
    autoOpen: true,     // open local images straight into the viewer
    ownWindow: true,    // …in a window of their own when opened from outside Chrome
    thumbSize: 160,
    sortKey: 'name',
    sortDir: 1,
    showHidden: false,
    filmstrip: true,
    slideshowSec: 4,
    jpegQuality: 92,
    infoPanel: false,
  };
  const store = (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) || null;
  const loadSettings = () => new Promise((resolve) => {
    if (!store) { resolve({ ...DEFAULTS }); return; }
    try {
      store.get(DEFAULTS, (v) => resolve({ ...DEFAULTS, ...(v || {}) }));
    } catch (e) {
      resolve({ ...DEFAULTS });
    }
  });
  const saveSettings = (patch) => {
    if (!store) return;
    try { store.set(patch); } catch (e) { /* extension was reloaded; ignore */ }
  };

  // -------------------------------------------------------------------- icons
  const svg = (body, attrs = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" ${attrs}>${body}</svg>`;
  const ICON = {
    up: svg('<path d="M12 19V5M5 12l7-7 7 7"/>'),
    grid: svg('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
    list: svg('<path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"/>'),
    options: svg('<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>'),
    zoomIn: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M11 8v6M8 11h6"/>'),
    zoomOut: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4M8 11h6"/>'),
    fit: svg('<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>'),
    rotL: svg('<path d="M3 4v6h6"/><path d="M3.5 15a9 9 0 1 0 2.1-9.4L3 10"/>'),
    rotR: svg('<path d="M21 4v6h-6"/><path d="M20.5 15a9 9 0 1 1-2.1-9.4L21 10"/>'),
    play: svg('<path d="M7 4.5v15l12.5-7.5z"/>'),
    pause: svg('<path d="M8 5v14M16 5v14"/>'),
    strip: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 15h18M9 15v6M15 15v6"/>'),
    fullscreen: svg('<path d="M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6"/>'),
    external: svg('<path d="M14 3h7v7M10 14L21 3M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>'),
    trash: svg('<path d="M3 6h18M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6M5.5 6l1 13.5A2 2 0 0 0 8.5 21.5h7a2 2 0 0 0 2-2L18.5 6M10 10.5v6.5M14 10.5v6.5"/>'),
    sortAsc: svg('<path d="M3 8l4-4 4 4M7 4v16M12 11h4M12 15.5h6.5M12 20h9"/>'),
    sortDesc: svg('<path d="M3 16l4 4 4-4M7 20V4M12 4h9M12 8.5h6.5M12 13h4"/>'),
    crop: svg('<path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14"/>'),
    flipH: svg('<path d="M12 3v18" stroke-dasharray="2.5 2.5"/><path d="M9 7v10H3zM15 7v10h6z"/>'),
    flipV: svg('<path d="M3 12h18" stroke-dasharray="2.5 2.5"/><path d="M7 9h10V3zM7 15h10v6z"/>'),
    swap: svg('<rect x="2.5" y="8" width="11" height="8" rx="1.5"/><rect x="16" y="4.5" width="5.5" height="15" rx="1.5"/>'),
    close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    chevL: svg('<path d="M15 18l-6-6 6-6"/>'),
    chevR: svg('<path d="M9 18l6-6-6-6"/>'),
    folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4.2l2 2.2H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', 'class="folder-ico"'),
    info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.6v.01"/>'),
    more: svg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>'),
    search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.3-4.3"/>'),
    up1: svg('<path d="M12 19V5M5 12l7-7 7 7"/>'),
  };

  // ---------------------------------------------------------------------- CSS
  const CSS = `
:host { all: initial; }
[hidden] { display: none !important; }
* { box-sizing: border-box; }
.app {
  position: fixed; inset: 0; z-index: 2147483646;
  display: flex; flex-direction: row;
  font: 13px/1.35 system-ui, -apple-system, "Segoe UI", Cantarell, Ubuntu, "Noto Sans", sans-serif;
  --bg: #1d1d1d; --fg: #e9e9e9; --muted: #9d9d9d; --bar: #2b2b2b; --tile: #262626;
  --hover: #353535; --border: #3d3d3d; --accent: #3d8fe6; --accent-soft: rgba(61,143,230,.22);
  --ts: 160px;
  background: var(--bg); color: var(--fg); color-scheme: dark;
}
@media (prefers-color-scheme: light) {
  .app { --bg: #f7f6f5; --fg: #202020; --muted: #6b6b6b; --bar: #ebe9e7; --tile: #ffffff;
         --hover: #e2e0dd; --border: #d4d1cd; --accent-soft: rgba(61,143,230,.16); color-scheme: light; }
}
.content { position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; }
.browser { display: flex; flex-direction: column; flex: 1; min-height: 0; position: relative; }
.bar { display: flex; align-items: center; gap: 4px; flex: none; min-height: 46px; padding: 6px 8px;
       background: var(--bar); border-bottom: 1px solid var(--border); overflow: hidden; }
button, select, input { font: inherit; color: inherit; }
.bar button, .backbtn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: none;
  min-width: 32px; height: 32px; padding: 0 7px; border: 1px solid transparent; border-radius: 7px;
  background: transparent; cursor: pointer; }
.bar button:hover { background: var(--hover); border-color: var(--border); }
.bar button:disabled { opacity: .35; cursor: default; background: transparent; border-color: transparent; }
.bar button.on { background: var(--accent-soft); border-color: var(--accent); }
.bar button.txt, .zoomlabel { font-size: 12px; font-variant-numeric: tabular-nums; }
.zoomlabel { min-width: 56px !important; }
svg { width: 18px; height: 18px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8;
      stroke-linecap: round; stroke-linejoin: round; }
.crumbs { display: flex; align-items: center; min-width: 0; overflow: hidden; white-space: nowrap; flex: 0 1 auto; }
.crumbs a { color: inherit; text-decoration: none; padding: 4px 6px; border-radius: 6px; flex: none; }
.crumbs a:hover { background: var(--hover); }
.crumbs a:last-child { font-weight: 600; }
.crumbs .sl { color: var(--muted); flex: none; }
.grow { flex: 1 1 0; min-width: 8px; }
.count { color: var(--muted); white-space: nowrap; margin: 0 8px; flex: none; }
select.sort { height: 32px; padding: 0 6px; border: 1px solid var(--border); border-radius: 7px; background: var(--tile); flex: none; }
input.tsize { width: 110px; accent-color: var(--accent); flex: none; margin: 0 6px; }
.grid { flex: 1; min-height: 0; overflow-y: auto; padding: 12px; outline: none;
  display: grid; grid-template-columns: repeat(auto-fill, minmax(calc(var(--ts) + 18px), 1fr));
  gap: 6px; align-content: start; }
.tile { display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 0; padding: 8px;
  border: 1px solid transparent; border-radius: 9px; color: inherit; text-decoration: none; cursor: pointer; }
.tile:hover { background: var(--hover); }
.tile.sel { background: var(--accent-soft); border-color: var(--accent); }
.thumb { position: relative; width: var(--ts); height: var(--ts); display: flex; align-items: center; justify-content: center;
  border-radius: 5px; background: var(--tile); overflow: hidden; }
.tile.picked { background: var(--accent-soft); }
.tile.picked .thumb::before { content: ""; position: absolute; left: 6px; top: 6px; z-index: 1; width: 22px; height: 22px;
  border-radius: 50%; box-shadow: 0 0 0 2px var(--bg); background: var(--accent) no-repeat center / 15px
  url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M5 12.5l4.5 4.5L19 7.5' fill='none' stroke='white' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); }
.badge { position: absolute; right: 5px; bottom: 5px; padding: 1px 5px; border-radius: 4px; background: rgba(0,0,0,.62);
  color: #fff; font-size: 10px; font-weight: 600; letter-spacing: .3px; pointer-events: none; font-variant-numeric: tabular-nums; }
.badge.video::before { content: "\\25B6\\FE0E "; font-size: 8px; vertical-align: 1px; }
.thumb.pending::after { content: ""; width: 20px; height: 20px; border-radius: 50%; border: 2px solid var(--border);
  border-top-color: var(--muted); animation: fsvspin 1s linear infinite; }
@keyframes fsvspin { to { transform: rotate(360deg); } }
.filter { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 8px; margin: 0 2px;
  border: 1px solid var(--border); border-radius: 7px; background: var(--tile); flex: 0 1 200px; min-width: 90px; color: var(--muted); }
.filter:focus-within { border-color: var(--accent); }
.filter.on { border-color: var(--accent); }
.filter input { border: 0; outline: 0; background: transparent; width: 100%; min-width: 0; height: 100%; color: var(--fg); }
.filter input::-webkit-search-cancel-button { filter: grayscale(1); }
.filter svg { width: 15px; height: 15px; }
.thumb img { width: 100%; height: 100%; object-fit: scale-down; display: block; }
.folder .thumb { background: transparent; }
.folder-ico { width: 64%; height: 64%; fill: #d8a33e; stroke: #b9862a; stroke-width: 1; }
.tile.broken img { display: none; }
.tile.broken .thumb::after { content: "can't display"; color: var(--muted); font-size: 11px; }
.cap { width: 100%; text-align: center; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.empty { position: absolute; inset: 60px 0 0; display: flex; align-items: center; justify-content: center;
  color: var(--muted); font-size: 15px; pointer-events: none; }

.viewer { position: absolute; inset: 0; display: flex; flex-direction: column; background: #0f0f0f; color: #ececec;
  --fg: #ececec; --muted: #9a9a9a; --bar: #1f1f1f; --hover: #333; --border: #343434; --tile: #262626;
  --accent-soft: rgba(61,143,230,.22); color-scheme: dark; }
.vtitle { display: flex; flex-direction: column; min-width: 0; margin-left: 6px; line-height: 1.25; }
.vname, .ename { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vmeta, .einfo { color: var(--muted); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vpos { color: var(--muted); margin-right: 8px; white-space: nowrap; font-variant-numeric: tabular-nums; flex: none; }
.sep { width: 1px; height: 20px; background: var(--border); margin: 0 4px; flex: none; }
.stage { position: relative; flex: 1; min-height: 0; overflow: hidden; outline: none; touch-action: none; user-select: none; }
.stage.can-pan { cursor: grab; }
.stage.panning { cursor: grabbing; }
.photo { position: absolute; left: 50%; top: 50%; max-width: none; max-height: none; transform-origin: 50% 50%;
  user-select: none; -webkit-user-drag: none; }
video.photo { background: #000; outline: none; }
.photo.pixelated { image-rendering: pixelated; }
.msg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px;
  text-align: center; color: var(--muted); font-size: 15px; }
.nav { position: absolute; top: 50%; width: 46px; height: 80px; margin-top: -40px; display: flex; align-items: center;
  justify-content: center; border: 0; border-radius: 10px; background: rgba(0,0,0,.4); color: #fff; opacity: 0;
  transition: opacity .15s; cursor: pointer; }
.nav svg { width: 30px; height: 30px; stroke-width: 2.2; }
.stage:hover .nav { opacity: .65; }
.stage .nav:hover { opacity: 1; background: rgba(0,0,0,.65); }
.nav:disabled { display: none; }
.prev { left: 12px; }
.next { right: 12px; }
.strip { position: relative; flex: none; height: 108px; overflow-x: auto; overflow-y: hidden; background: var(--bar);
  border-top: 1px solid var(--border); scrollbar-width: thin; }
.track { display: flex; align-items: center; gap: 5px; height: 100%; width: max-content; padding: 0 10px; }
.sthumb { flex: none; width: 86px; height: 86px; padding: 0; display: flex; align-items: center; justify-content: center;
  overflow: hidden; border: 2px solid transparent; border-radius: 6px; background: #161616; cursor: pointer;
  opacity: .72; transition: opacity .12s; color: var(--muted); }
.sthumb:hover { opacity: 1; }
.sthumb.cur { opacity: 1; border-color: var(--accent); box-shadow: 0 0 0 2px rgba(61,143,230,.35); }
.sthumb img { width: 100%; height: 100%; object-fit: scale-down; display: block; }
.sthumb.broken img { display: none; }
.sthumb.broken::after { content: "?"; }
.sthumb.pending img { display: none; }
.sthumb.pending::after { content: ""; width: 16px; height: 16px; border-radius: 50%; border: 2px solid #444;
  border-top-color: #999; animation: fsvspin 1s linear infinite; }
.viewer.fs .vbar { position: absolute; top: 0; left: 0; right: 0; z-index: 3; background: rgba(20,20,20,.88); }
.viewer.fs .strip { position: absolute; bottom: 0; left: 0; right: 0; z-index: 3; background: rgba(20,20,20,.88); }
.viewer.fs .vbar, .viewer.fs .strip { transition: opacity .25s; }
.viewer.fs.idle .vbar, .viewer.fs.idle .strip, .viewer.fs.idle .nav { opacity: 0; pointer-events: none; }
.viewer.fs.idle .stage { cursor: none; }

.popover { position: absolute; top: 50px; right: 8px; z-index: 5; width: 410px; max-width: calc(100% - 16px);
  max-height: calc(100% - 62px); overflow: auto;
  padding: 12px 14px; background: var(--bar); border: 1px solid var(--border); border-radius: 12px;
  box-shadow: 0 10px 30px rgba(0,0,0,.35); }
.popover label { display: flex; align-items: center; gap: 8px; margin: 4px 0 8px; }
.popover label.sub { margin-left: 24px; margin-top: -2px; }
.popover select { margin-left: auto; height: 28px; border: 1px solid var(--border); border-radius: 6px; background: var(--tile); }
.cacheline { display: flex; align-items: center; gap: 10px; margin: 2px 0 4px; color: var(--muted); font-size: 12px; }
.linkbtn { border: 0; background: none; color: var(--accent); cursor: pointer; padding: 0; font: inherit; }
.linkbtn:hover { text-decoration: underline; }
.keys { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin-top: 10px; padding-top: 10px;
  border-top: 1px solid var(--border); font-size: 12px; color: var(--muted); }
.keys .kh { grid-column: 1 / -1; color: var(--fg); font-weight: 600; margin-top: 4px; }
kbd { font: 11px ui-monospace, "DejaVu Sans Mono", monospace; color: var(--fg); background: var(--tile);
  border: 1px solid var(--border); border-radius: 4px; padding: 1px 5px; white-space: nowrap;
  justify-self: start; align-self: start; }
/* editing */
.bar button.tbtn { padding: 0 12px; font-size: 12.5px; }
.bar button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.bar button.primary:hover { background: #4f9cf0; border-color: #4f9cf0; }
.bar button.primary:disabled { background: transparent; border-color: var(--border); color: inherit; }
.field { display: inline-flex; align-items: center; gap: 6px; flex: none; color: var(--muted); font-size: 12px; }
.field select { height: 30px; padding: 0 4px; border: 1px solid var(--border); border-radius: 7px; background: var(--tile); color: var(--fg); }
.ebar.busy button, .ebar.busy select { pointer-events: none; opacity: .5; }
.viewer.editing .nav { display: none; }
.crop { position: absolute; inset: 0; z-index: 2; cursor: crosshair; touch-action: none; }
.cbox { position: absolute; cursor: move; outline: 1px solid rgba(255,255,255,.95); box-shadow: 0 0 0 100vmax rgba(0,0,0,.6); }
.thirds { position: absolute; inset: 0; pointer-events: none;
  background-image:
    linear-gradient(to right, transparent calc(33.33% - .5px), rgba(255,255,255,.4) calc(33.33% - .5px) calc(33.33% + .5px),
      transparent calc(33.33% + .5px) calc(66.67% - .5px), rgba(255,255,255,.4) calc(66.67% - .5px) calc(66.67% + .5px),
      transparent calc(66.67% + .5px)),
    linear-gradient(to bottom, transparent calc(33.33% - .5px), rgba(255,255,255,.4) calc(33.33% - .5px) calc(33.33% + .5px),
      transparent calc(33.33% + .5px) calc(66.67% - .5px), rgba(255,255,255,.4) calc(66.67% - .5px) calc(66.67% + .5px),
      transparent calc(66.67% + .5px)); }
.cbox i { position: absolute; width: 14px; height: 14px; margin: -7px 0 0 -7px; background: #fff;
  border: 1px solid rgba(0,0,0,.55); border-radius: 3px; box-shadow: 0 1px 3px rgba(0,0,0,.4); }
.cbox i::before { content: ""; position: absolute; inset: -9px; }
.cbox i[data-h="nw"] { left: 0; top: 0; cursor: nwse-resize; }
.cbox i[data-h="n"] { left: 50%; top: 0; cursor: ns-resize; }
.cbox i[data-h="ne"] { left: 100%; top: 0; cursor: nesw-resize; }
.cbox i[data-h="e"] { left: 100%; top: 50%; cursor: ew-resize; }
.cbox i[data-h="se"] { left: 100%; top: 100%; cursor: nwse-resize; }
.cbox i[data-h="s"] { left: 50%; top: 100%; cursor: ns-resize; }
.cbox i[data-h="sw"] { left: 0; top: 100%; cursor: nesw-resize; }
.cbox i[data-h="w"] { left: 0; top: 50%; cursor: ew-resize; }
.modal { position: absolute; inset: 0; z-index: 30; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,.5); }
.mbox { width: min(480px, calc(100% - 32px)); padding: 18px 20px 16px; background: #262626; color: #ececec;
  border: 1px solid #3c3c3c; border-radius: 14px; box-shadow: 0 20px 60px rgba(0,0,0,.5); }
.mbox h3 { margin: 0 0 8px; font-size: 15px; font-weight: 600; }
.mbox p { margin: 0 0 16px; color: #c4c4c4; line-height: 1.5; white-space: pre-line; }
.mbtns { display: flex; justify-content: flex-end; gap: 8px; }
.mbtns button { height: 32px; padding: 0 14px; border: 1px solid #474747; border-radius: 8px; background: #313131; color: #eee; cursor: pointer; }
.mbtns button:hover { background: #3a3a3a; }
.mbtns button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.mbtns button.danger { background: #c9443d; border-color: #c9443d; color: #fff; }
.toast { position: absolute; left: 50%; bottom: 128px; z-index: 25; transform: translateX(-50%); padding: 9px 16px;
  border-radius: 10px; background: rgba(34,34,34,.96); border: 1px solid #474747; color: #eee;
  box-shadow: 0 6px 20px rgba(0,0,0,.4); pointer-events: none; white-space: nowrap; }
.toast.actionable { display: flex; align-items: center; gap: 14px; pointer-events: auto; }
.toast button { padding: 2px 4px; border: 0; background: none; color: #7db8ff; font: inherit; font-weight: 600; cursor: pointer; }
.toast button:hover { text-decoration: underline; }
/* info panel */
.info { flex: none; width: 300px; overflow-y: auto; padding: 16px 16px 24px; font-size: 12.5px; line-height: 1.45;
  background: var(--bar); border-left: 1px solid var(--border); }
.app.viewing .info { background: #1a1a1a; color: #e6e6e6; --muted: #9a9a9a; --border: #2e2e2e; color-scheme: dark; }
.info h4 { margin: 0 0 2px; font-size: 14px; font-weight: 600; word-break: break-word; }
.info .ipath { color: var(--muted); font-size: 11.5px; word-break: break-all; margin-bottom: 14px; }
.info dl { display: grid; grid-template-columns: auto 1fr; gap: 7px 12px; margin: 0; }
.info dt { color: var(--muted); white-space: nowrap; }
.info dd { margin: 0; word-break: break-word; }
.info a { color: var(--accent); text-decoration: none; }
.info a:hover { text-decoration: underline; }
.info .inote { color: var(--muted); margin-top: 12px; }
/* menus */
.menu { position: absolute; z-index: 28; min-width: 250px; padding: 5px; color: var(--fg); background: var(--bar);
  border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.35); }
.app.viewing .menu { --fg: #e9e9e9; --bar: #262626; --hover: #333; --border: #3a3a3a; --tile: #1e1e1e; color-scheme: dark; }
.menu button { display: flex; width: 100%; align-items: center; gap: 12px; padding: 7px 10px; border: 0; border-radius: 6px;
  background: none; color: inherit; text-align: left; cursor: pointer; font: inherit; white-space: nowrap; }
.menu button:hover:not(:disabled), .menu button:focus-visible { background: var(--hover); outline: none; }
.menu button:disabled { opacity: .4; cursor: default; }
.menu button.danger { color: #ff7d74; }
.menu kbd { margin-left: auto; }
.menu hr { border: 0; border-top: 1px solid var(--border); margin: 4px 2px; }
.menu .mhead { padding: 4px 10px 6px; color: var(--muted); font-size: 11.5px; }
/* dialogs with fields */
.mcontent:empty { display: none; }
.mcontent { margin: -4px 0 14px; }
.mbox label.mlbl { display: block; margin: 0 0 6px; color: #c4c4c4; }
.mbox input.mtext { width: 100%; height: 34px; padding: 0 10px; border: 1px solid #4a4a4a; border-radius: 8px;
  background: #1c1c1c; color: #eee; font: inherit; }
.mbox input.mtext:focus { outline: none; border-color: var(--accent); }
.mbox input.mnum { width: 90px; }
.mrow { display: flex; gap: 10px; align-items: center; margin-top: 10px; color: #c4c4c4; }
.merror { color: #ff8a80; font-size: 12px; margin-top: 6px; min-height: 16px; white-space: pre-line; }
.mnames { margin-top: 8px; padding: 8px 10px; max-height: 110px; overflow: auto; border-radius: 8px; background: #1c1c1c;
  color: #bdbdbd; font-size: 12px; white-space: pre; }
.mbox.wide { width: min(560px, calc(100% - 32px)); }
.dlist { height: 250px; overflow: auto; margin-top: 8px; border: 1px solid #3c3c3c; border-radius: 8px; background: #1c1c1c; }
.dlist button { display: flex; align-items: center; gap: 9px; width: 100%; padding: 6px 10px; border: 0; background: none;
  color: #e6e6e6; text-align: left; cursor: pointer; font: inherit; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dlist button:hover, .dlist button:focus-visible { background: #2f2f2f; outline: none; }
.dlist button svg { width: 17px; height: 17px; flex: none; }
.dlist .folder-ico { fill: #d8a33e; stroke: #b9862a; }
.dlist .dnote { padding: 10px; color: #9a9a9a; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.chips button { height: 26px; max-width: 220px; padding: 0 10px; border: 1px solid #474747; border-radius: 13px; background: #2c2c2c;
  color: #ddd; cursor: pointer; font: 12px system-ui, sans-serif; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.chips button:hover { background: #363636; }
.mbtns .left { margin-right: auto; }
@media (max-width: 1180px) { .field .lbl { display: none; } }
@media (max-width: 960px) { .ebar .vtitle { display: none; } }
@media (max-width: 860px) {
  .count, input.tsize, .info { display: none; }
  .vbar [data-act="rotl"], .vbar [data-act="rotr"], .vbar [data-act="actual"], .bar .sep { display: none; }
}
@media (max-width: 620px) {
  .vpos, .vbar [data-act="zoomin"], .vbar [data-act="zoomout"], .vbar [data-act="original"] { display: none; }
}
.backbtn { position: fixed; right: 18px; bottom: 18px; z-index: 2147483646; height: 38px; padding: 0 14px;
  background: #2b2b2b; color: #eee; border: 1px solid #444; border-radius: 10px; box-shadow: 0 4px 14px rgba(0,0,0,.3);
  font: 13px system-ui, sans-serif; }
.backbtn:hover { background: #383838; }
`;

  // ----------------------------------------------------------------- template
  const TEMPLATE = `
<div class="app">
 <div class="content">
  <section class="browser">
    <header class="bar">
      <button data-act="up" title="Parent folder (Backspace)">${ICON.up}</button>
      <nav class="crumbs" aria-label="Folder path"></nav>
      <span class="grow"></span>
      <label class="filter" title="Show only names containing… (/ or Ctrl+F)">${ICON.search}<input type="search" placeholder="Filter" spellcheck="false" aria-label="Filter by name"></label>
      <span class="count"></span>
      <select class="sort" title="Sort by">
        <option value="name">Name</option>
        <option value="taken">Date taken</option>
        <option value="mtime">Date modified</option>
        <option value="size">Size</option>
        <option value="type">Type</option>
      </select>
      <button data-act="sortdir" class="sortdir"></button>
      <input class="tsize" type="range" min="80" max="320" step="10" title="Thumbnail size (+ / −)">
      <button data-act="info" class="infobtn" title="Photo info (I)">${ICON.info}</button>
      <button data-act="menu" class="menubtn" title="Actions for the selected files">${ICON.more}</button>
      <button data-act="options" title="Options and keyboard shortcuts">${ICON.options}</button>
      <button data-act="plain" title="Show Chrome's plain file list">${ICON.list}</button>
    </header>
    <main class="grid" tabindex="0"></main>
    <div class="empty" hidden>No pictures, videos or folders here.</div>
  </section>

  <section class="viewer" hidden>
    <header class="bar vbar">
      <button data-act="close" title="Back to folder (Esc)">${ICON.grid}</button>
      <div class="vtitle"><span class="vname"></span><span class="vmeta"></span></div>
      <span class="grow"></span>
      <span class="vpos"></span>
      <button data-act="zoomout" title="Zoom out (−)">${ICON.zoomOut}</button>
      <button data-act="zoomtoggle" class="zoomlabel" title="Toggle fit / 100% (or double-click the image)">100%</button>
      <button data-act="zoomin" title="Zoom in (+)">${ICON.zoomIn}</button>
      <button data-act="fit" title="Fit to window (X)">${ICON.fit}</button>
      <button data-act="actual" class="txt" title="Actual size (1)">1:1</button>
      <span class="sep"></span>
      <button data-act="rotl" title="Rotate left (Shift+R)">${ICON.rotL}</button>
      <button data-act="rotr" title="Rotate right (R)">${ICON.rotR}</button>
      <button data-act="edit" title="Crop, rotate and save (C)">${ICON.crop}</button>
      <button data-act="trash" title="Move to the Trash (Delete). Shift+click or Shift+Delete deletes permanently">${ICON.trash}</button>
      <button data-act="info" class="infobtn" title="Photo info (I)">${ICON.info}</button>
      <button data-act="menu" class="menubtn" title="More actions">${ICON.more}</button>
      <span class="sep"></span>
      <button data-act="slideshow" title="Slideshow (S)">${ICON.play}</button>
      <button data-act="strip" title="Show or hide the filmstrip (T)">${ICON.strip}</button>
      <button data-act="fullscreen" title="Fullscreen (F)">${ICON.fullscreen}</button>
      <button data-act="original" title="Open the original in a new tab">${ICON.external}</button>
    </header>
    <header class="bar ebar" hidden>
      <button data-act="editcancel" title="Cancel (Esc)">${ICON.close}</button>
      <div class="vtitle"><span class="ename"></span><span class="einfo"></span></div>
      <span class="grow"></span>
      <label class="field"><span class="lbl">Aspect</span>
        <select class="aspect" title="Aspect ratio">
          <option value="free">Free</option>
          <option value="orig">Original</option>
          <option value="1:1">Square</option>
          <option value="3:2">3:2</option>
          <option value="4:3">4:3</option>
          <option value="5:4">5:4</option>
          <option value="7:5">7:5</option>
          <option value="16:9">16:9</option>
        </select>
      </label>
      <button data-act="aspectswap" title="Swap portrait / landscape">${ICON.swap}</button>
      <span class="sep"></span>
      <button data-act="erotl" title="Rotate left (Shift+R)">${ICON.rotL}</button>
      <button data-act="erotr" title="Rotate right (R)">${ICON.rotR}</button>
      <button data-act="flipx" title="Flip horizontally (H)">${ICON.flipH}</button>
      <button data-act="flipy" title="Flip vertically (V)">${ICON.flipV}</button>
      <button data-act="editreset" class="tbtn" title="Undo all changes">Reset</button>
      <span class="sep"></span>
      <label class="field"><span class="lbl">Size</span>
        <select class="resize" title="Resize when saving (longest side)">
          <option value="0">Original</option>
          <option value="3840">3840 px</option>
          <option value="2560">2560 px</option>
          <option value="1920">1920 px</option>
          <option value="1600">1600 px</option>
          <option value="1280">1280 px</option>
          <option value="1024">1024 px</option>
          <option value="800">800 px</option>
          <option value="640">640 px</option>
        </select>
      </label>
      <span class="sep"></span>
      <button data-act="overwrite" class="tbtn" title="Replace the original file">Overwrite…</button>
      <button data-act="savecopy" class="tbtn primary" title="Save as a new file next to the original (Enter)">Save copy</button>
    </header>
    <div class="stage" tabindex="-1">
      <img class="photo" alt="" hidden>
      <div class="msg" hidden></div>
      <div class="crop" hidden>
        <div class="cbox"><div class="thirds"></div><i data-h="nw"></i><i data-h="n"></i><i data-h="ne"></i><i data-h="e"></i><i data-h="se"></i><i data-h="s"></i><i data-h="sw"></i><i data-h="w"></i></div>
      </div>
      <button class="nav prev" data-act="prev" title="Previous (←)">${ICON.chevL}</button>
      <button class="nav next" data-act="next" title="Next (→)">${ICON.chevR}</button>
    </div>
    <div class="strip"><div class="track"></div></div>
  </section>
 </div>
  <aside class="info" hidden aria-label="Photo info"></aside>
  <div class="menu" role="menu" hidden></div>

  <div class="popover" hidden>
    <label><input type="checkbox" data-opt="showHidden"> Show hidden files</label>
    <label><input type="checkbox" data-opt="autoOpen"> Open local images in this viewer</label>
    <label class="sub"><input type="checkbox" data-opt="ownWindow"> …in their own window when opened from the file manager</label>
    <label>Slideshow delay
      <select data-opt="slideshowSec">
        <option value="2">2 s</option><option value="3">3 s</option><option value="4">4 s</option>
        <option value="6">6 s</option><option value="10">10 s</option>
      </select>
    </label>
    <label>JPEG quality when saving
      <select data-opt="jpegQuality">
        <option value="85">85</option><option value="90">90</option><option value="92">92</option>
        <option value="95">95</option><option value="98">98</option><option value="100">100</option>
      </select>
    </label>
    <div class="cacheline"><span class="cachesize">Thumbnail cache</span> <button data-act="clearcache" class="linkbtn">Clear</button></div>
    <div class="keys">
      <span class="kh">Folder</span>
      <kbd>Arrows</kbd><span>Move around</span>
      <kbd>Ctrl+click · Shift+click</kbd><span>Select several</span>
      <kbd>Shift+Arrows · Ctrl+A</kbd><span>Select a range · everything</span>
      <kbd>Esc</kbd><span>Clear the selection, then the filter</span>
      <kbd>Enter</kbd><span>Open picture or folder</span>
      <kbd>Backspace</kbd><span>Parent folder</span>
      <kbd>/ or Ctrl+F</kbd><span>Filter by name</span>
      <kbd>+ −</kbd><span>Thumbnail size</span>
      <span class="kh">Viewer</span>
      <kbd>Space / Backspace</kbd><span>Next / previous</span>
      <kbd>→ ←</kbd><span>Next / previous (pans when zoomed in)</span>
      <kbd>Wheel</kbd><span>Next / previous (pans when zoomed in)</span>
      <kbd>Ctrl+Wheel</kbd><span>Zoom at the pointer</span>
      <kbd>+ − 1 2 3 X</kbd><span>Zoom in, out, 100%, 200%, 300%, fit</span>
      <kbd>R / Shift+R</kbd><span>Turn the view right / left</span>
      <kbd>Enter</kbd><span>Play or pause a video</span>
      <kbd>S · F · T</kbd><span>Slideshow · fullscreen · filmstrip</span>
      <kbd>Home / End</kbd><span>First / last picture</span>
      <kbd>Esc</kbd><span>Back to the folder</span>
      <span class="kh">Files (viewer or folder)</span>
      <kbd>I</kbd><span>Photo info</span>
      <kbd>] / [</kbd><span>Rotate JPEG right / left, losslessly (saved)</span>
      <kbd>F2</kbd><span>Rename</span>
      <kbd>F7 · F8</kbd><span>Copy to… · move to… another folder</span>
      <kbd>Ctrl+C</kbd><span>Copy the file's path</span>
      <kbd>Delete</kbd><span>Move to the Trash</span>
      <kbd>Shift+Delete</kbd><span>Delete permanently (asks first)</span>
      <kbd>Ctrl+Z</kbd><span>Undo the last trash, move, rename or rotation</span>
      <kbd>Right-click</kbd><span>All of these in a menu (also the ⋯ button)</span>
      <span class="kh">Editing</span>
      <kbd>C</kbd><span>Crop, rotate, flip or resize the image</span>
      <kbd>Drag</kbd><span>Move the box, pull a handle, or draw a new box</span>
      <kbd>Arrows</kbd><span>Nudge the box (Shift: 10 px)</span>
      <kbd>R · H · V</kbd><span>Rotate · flip horizontally · vertically</span>
      <kbd>Enter</kbd><span>Save a copy</span>
      <kbd>Esc</kbd><span>Cancel</span>
    </div>
  </div>

  <div class="modal" hidden>
    <div class="mbox" role="dialog" aria-modal="true"><h3></h3><p></p><div class="mcontent"></div><div class="mbtns"></div></div>
  </div>
  <div class="toast" hidden></div>
</div>
<button class="backbtn" data-act="thumbs" hidden>${ICON.grid}<span>Thumbnails</span></button>`;

  // -------------------------------------------------------------------- entry
  const contentType = document.contentType || '';
  if (contentType.startsWith('image/') || contentType.startsWith('video/')) {
    if (window.top === window) onImagePage();
    return;
  }
  if (location.pathname.endsWith('/') && document.getElementById('tbody')) {
    onFolderPage();
  }

  // ------------------------------------------- a single image opened directly
  async function onImagePage() {
    if ('raw' in hashParams()) return;          // "#raw" = show Chrome's plain view
    const base = location.href.split('#')[0].split('?')[0];
    const slash = base.lastIndexOf('/');
    const dirUrl = base.slice(0, slash + 1);
    const name = safeDecode(base.slice(slash + 1));
    const target = dirUrl + viewHash(name);
    const settings = await loadSettings();
    if (settings.autoOpen) {
      // A tab whose only history entry is this image was opened from outside Chrome
      // (file manager, command line): give it its own viewer window instead.
      if (settings.ownWindow && history.length <= 1 && (await moveToOwnWindow(target))) return;
      location.replace(target);
      return;
    }
    if (!document.body) return;                 // e.g. SVG documents
    const a = document.createElement('a');
    a.href = target;
    a.textContent = 'Browse folder (V)';
    Object.assign(a.style, {
      position: 'fixed', right: '16px', bottom: '16px', zIndex: '2147483647',
      padding: '8px 14px', borderRadius: '8px', background: 'rgba(30,30,30,.88)', color: '#fff',
      font: '13px system-ui, sans-serif', textDecoration: 'none', boxShadow: '0 2px 10px rgba(0,0,0,.4)',
    });
    document.body.appendChild(a);
    addEventListener('keydown', (ev) => {
      if ((ev.key === 'v' || ev.key === 'V') && !ev.ctrlKey && !ev.metaKey && !ev.altKey) location.href = target;
    });
  }

  async function moveToOwnWindow(url) {
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'fsv-open-window',
        url,
        screen: { w: screen.availWidth, h: screen.availHeight, l: screen.availLeft || 0, t: screen.availTop || 0 },
      });
      return !!(res && res.moved);
    } catch (err) {
      return false;                              // e.g. extension just reloaded: stay in this tab
    }
  }

  // ---------------------------------------------- read Chrome's folder listing
  function readListing() {
    const out = [];
    for (const a of document.querySelectorAll('#tbody a[href]')) {
      const cell = a.closest('td');
      const row = a.closest('tr');
      let name = (cell && cell.dataset.value) || a.textContent || '';
      const isDir = a.classList.contains('dir') || name.endsWith('/');
      name = name.replace(/\/$/, '');
      if (!name || name === '.' || name === '..') continue;
      const cols = row ? row.querySelectorAll('td.detailsColumn') : [];
      out.push({
        name,
        url: a.href,
        isDir,
        size: cols[0] ? Number(cols[0].dataset.value) || 0 : 0,
        mtime: cols[1] ? Number(cols[1].dataset.value) || 0 : 0,
        sizeText: isDir || !cols[0] ? '' : cols[0].textContent.trim(),
        dateText: cols[1] ? cols[1].textContent.trim() : '',
      });
    }
    return out;
  }

  // ------------------------------------------------------------ folder page UI
  async function onFolderPage() {
    const settings = await loadSettings();
    const all = readListing();
    const segs = location.pathname.split('/').filter(Boolean);
    const folderName = segs.length ? safeDecode(segs[segs.length - 1]) : '/';
    const originalTitle = document.title;

    // Mount in a shadow root so the listing page's CSS can't interfere.
    const host = document.createElement('div');
    host.id = 'filmstrip-viewer-host';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style>${TEMPLATE}`;
    const hideListing = document.createElement('style');
    hideListing.textContent =
      'html,body{margin:0!important;padding:0!important;overflow:hidden!important;height:100%!important}' +
      'body>:not(#filmstrip-viewer-host){display:none!important}';
    (document.head || document.documentElement).appendChild(hideListing);
    document.body.appendChild(host);
    document.title = folderName;

    const q = (s) => root.querySelector(s);
    const app = q('.app');
    const browser = q('.browser');
    const grid = q('.grid');
    const emptyMsg = q('.empty');
    const crumbs = q('.crumbs');
    const countEl = q('.count');
    const sortSel = q('.sort');
    const sortDirBtn = q('.sortdir');
    const sizeRange = q('.tsize');
    const popover = q('.popover');
    const optionsBtn = q('[data-act="options"]');
    const backBtn = q('.backbtn');
    const viewer = q('.viewer');
    const stage = q('.stage');
    const msg = q('.msg');
    const strip = q('.strip');
    const track = q('.track');
    const vname = q('.vname');
    const vmeta = q('.vmeta');
    const vpos = q('.vpos');
    const zoomLabel = q('.zoomlabel');
    const btnFit = q('[data-act="fit"]');
    const btnShow = q('[data-act="slideshow"]');
    const btnStrip = q('[data-act="strip"]');
    const btnFs = q('[data-act="fullscreen"]');
    const btnPrev = q('.nav.prev');
    const btnNext = q('.nav.next');
    const vbar = q('.vbar');
    const ebar = q('.ebar');
    const ename = q('.ename');
    const einfo = q('.einfo');
    const aspectSel = q('.aspect');
    const resizeSel = q('.resize');
    const btnSaveCopy = q('[data-act="savecopy"]');
    const btnOriginal = q('[data-act="original"]');
    const btnOverwrite = q('[data-act="overwrite"]');
    const cropEl = q('.crop');
    const cbox = q('.cbox');
    const modal = q('.modal');
    const toastEl = q('.toast');
    let photo = q('.photo');
    const filterBox = q('.filter');
    const filterInput = q('.filter input');
    const infoPanel = q('.info');
    const menuEl = q('.menu');
    const cacheSizeEl = q('.cachesize');
    const mbox = q('.mbox');
    const mcontent = q('.mcontent');

    // state
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    let items = [];          // folders + images, in grid order
    let images = [];         // images only, in viewer order
    let sel = -1;            // selected grid index
    let cur = -1;            // current image index
    let stripBuilt = false;
    let viewerOpen = false;
    let pushedHistory = false;
    let nat = { w: 1, h: 1 };
    let scale = 1;           // device pixels per image pixel
    let fitMode = true;
    let rot = 0;
    let tx = 0;
    let ty = 0;
    let loadToken = 0;
    let slideTimer = null;
    let idleTimer = null;
    let drag = null;
    let wheelAcc = 0;
    let lastWheel = 0;
    let lastFlip = 0;
    let fsExitedAt = 0;
    let fx = 1;              // flips (screen space), only changed while editing
    let fy = 1;
    let shownIdx = -1;       // index of the image currently decoded and on screen
    let editing = false;
    let edit = null;         // { startRot, crop: {x,y,w,h} in displayed image px, ratio, portrait, sameType }
    let cdrag = null;
    let busy = false;
    let dirHandle = null;    // folder access granted for this folder
    let toastTimer = null;
    let modalResolve = null;
    let modalCancel = false;
    let modalValidate = null;
    const preloads = [];
    const dpr = () => window.devicePixelRatio || 1;
    const folderUrl = location.href.split('#')[0];
    const pageFolder = folderUrl.split('?')[0];
    const picked = new Set();   // files selected for batch actions in the folder view
    let anchor = -1;            // where a Shift-selection starts
    let filterText = '';
    let filterTerms = [];
    let counts = { images: 0, videos: 0, folders: 0, others: 0, shown: 0, total: 0 };
    let progressText = '';
    let gridIndex = new Map();
    let stripIndex = new Map();
    const segsDecoded = segs.map(safeDecode);
    const folderPath = '/' + segsDecoded.join('/');

    // ---------------- background reader ----------------
    // Anything that needs a file's bytes (metadata, cached thumbnails, RAW previews, HEIC
    // pictures, video frames) comes from the extension's background reader page.
    async function reader(msg) {
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return { error: 'not running as an extension' };
      try {
        return (await chrome.runtime.sendMessage({ type: 'fsv-read', folder: pageFolder, ...msg })) || { error: 'no answer' };
      } catch (err) {
        return { error: String((err && err.message) || err) };
      }
    }
    const fileRef = (e) => ({ name: e.name, size: e.size, mtime: e.mtime, kind: e.kind });

    function blobUrl(t) {
      const bin = atob(t.b64);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return URL.createObjectURL(new Blob([u], { type: t.mime }));
    }

    const fmtDuration = (sec) => {
      if (!(sec >= 0)) return '';
      const t = Math.round(sec);
      const h = Math.floor(t / 3600);
      const m = Math.floor((t % 3600) / 60);
      const ss = String(t % 60).padStart(2, '0');
      return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
    };
    const badgeText = (e) => (e.kind === 'raw' ? extOf(e.name).toUpperCase() : e.kind === 'heic' ? 'HEIC'
      : e.kind === 'video' ? fmtDuration(e.duration) : '');

    // ---------------- thumbnails ----------------
    // Pictures Chrome shows by itself load straight from the file; big ones also get a small
    // cached copy for next time. RAW, HEIC and video thumbnails come from the reader.
    const DIRECT_ONLY = new Set(['gif', 'apng', 'svg', 'ico', 'cur']);
    const CACHE_MIN = 256 * 1024;
    const wantsReader = (e) => e.kind !== 'image' || (!DIRECT_ONLY.has(extOf(e.name)) && e.size >= CACHE_MIN);
    const thumbQueue = new Set();
    let thumbTimer = null;
    const makeQueue = [];
    let making = false;

    const tileObserver = new IntersectionObserver((list) => {
      for (const it of list) {
        if (!it.isIntersecting) continue;
        tileObserver.unobserve(it.target);
        const e = items[Number(it.target.dataset.i)];
        if (e) wantThumb(e);
      }
    }, { root: grid, rootMargin: '500px 0px' });
    const stripObserver = new IntersectionObserver((list) => {
      for (const it of list) {
        if (!it.isIntersecting) continue;
        stripObserver.unobserve(it.target);
        const e = images[Number(it.target.dataset.i)];
        if (e) wantThumb(e);
      }
    }, { root: strip, rootMargin: '0px 700px' });

    function wantThumb(e) {
      if (e.thumbSrc || e.thumbState === 'loading' || e.thumbState === 'broken') return;
      e.thumbState = 'loading';
      thumbQueue.add(e);
      if (!thumbTimer) thumbTimer = setTimeout(flushThumbs, 30);
    }

    function showThumb(e) {
      const ti = gridIndex.get(e);
      const t = ti === undefined ? null : grid.children[ti];
      const si = stripIndex.get(e);
      const b = si === undefined ? null : track.children[si];
      for (const el of [t, b]) {
        if (!el) continue;
        const box = el.classList.contains('tile') ? el.querySelector('.thumb') : el;
        box.classList.remove('pending');
        el.classList.toggle('broken', e.thumbState === 'broken');
        const im = el.querySelector('img');
        if (im && e.thumbSrc && im.getAttribute('src') !== e.thumbSrc) im.src = e.thumbSrc;
        const badge = el.querySelector('.badge');
        if (badge) badge.textContent = badgeText(e);
      }
    }

    function setThumb(e, src, t) {
      e.thumbSrc = src;
      e.thumbState = 'ready';
      if (t && t.duration) e.duration = t.duration;
      showThumb(e);
    }

    function thumbBroken(e, why) {
      e.thumbState = 'broken';
      e.thumbError = why || '';
      showThumb(e);
    }

    async function flushThumbs() {
      thumbTimer = null;
      const batch = [...thumbQueue].slice(0, 30);
      for (const e of batch) thumbQueue.delete(e);
      if (thumbQueue.size) thumbTimer = setTimeout(flushThumbs, 0);
      const look = batch.filter((e) => e.kind === 'image');
      const make = batch.filter((e) => e.kind !== 'image');
      await Promise.all([
        (async () => {
          if (!look.length) return;
          const fallback = setTimeout(() => {                 // don't keep anyone waiting on a cache
            for (const e of look) if (e.thumbState === 'loading') setThumb(e, e.url);
          }, 1500);
          const res = await reader({ op: 'thumbs', files: look.map(fileRef), make: false });
          clearTimeout(fallback);
          for (const e of look) {
            const t = res.thumbs && res.thumbs[e.name];
            if (t && t.b64) {
              setThumb(e, blobUrl(t), t);
            } else {
              if (e.thumbState === 'loading') setThumb(e, e.url);
              if (!res.error) queueMake(e);
            }
          }
        })(),
        ...make.map(async (e) => {
          const res = await reader({ op: 'thumbs', files: [fileRef(e)], make: true, priority: 1 });
          const t = res.thumbs && res.thumbs[e.name];
          if (t && t.b64) setThumb(e, blobUrl(t), t);
          else thumbBroken(e, (t && t.error) || res.error);
        }),
      ]);
    }

    function queueMake(e) {                      // cache big pictures quietly for the next visit
      makeQueue.push(e);
      if (!making) pumpMake();
    }

    async function pumpMake() {
      making = true;
      while (makeQueue.length) {
        if (document.hidden) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        const batch = makeQueue.splice(0, 4);
        await reader({ op: 'thumbs', files: batch.map(fileRef), make: true, reply: false, priority: 5 });
      }
      making = false;
    }

    function forgetThumb(e) {                    // the file changed: load a fresh thumbnail
      if (e.thumbSrc && e.thumbSrc.startsWith('blob:')) URL.revokeObjectURL(e.thumbSrc);
      if (e.fullSrc) URL.revokeObjectURL(e.fullSrc);
      e.thumbSrc = null;
      e.fullSrc = null;
      e.thumbState = undefined;
      e.meta = undefined;
      e.taken = undefined;
    }

    // ---------------- selection ----------------
    function renderPicks() {
      for (const t of grid.querySelectorAll('.tile.picked')) t.classList.remove('picked');
      for (const e of picked) {
        const i = gridIndex.get(e);
        if (i !== undefined && grid.children[i]) grid.children[i].classList.add('picked');
      }
      updateCount();
    }

    function togglePick(e) {
      if (!e || e.isDir) return;
      if (picked.has(e)) picked.delete(e);
      else picked.add(e);
      renderPicks();
    }

    function pickRange(a, b, add) {
      if (!add) picked.clear();
      const lo = Math.max(0, Math.min(a, b));
      const hi = Math.min(items.length - 1, Math.max(a, b));
      for (let i = lo; i <= hi; i++) if (items[i] && !items[i].isDir) picked.add(items[i]);
      renderPicks();
    }

    function clearPicks() {
      if (!picked.size) return false;
      picked.clear();
      renderPicks();
      return true;
    }

    /** The files an action applies to: the current picture in the viewer, else the
     *  selected files, else the focused one. */
    function targets() {
      if (viewerOpen) return images[cur] ? [images[cur]] : [];
      if (picked.size) return items.filter((e) => picked.has(e));
      const e = items[sel];
      return e && !e.isDir ? [e] : [];
    }

    function updateCount() {
      let text;
      if (progressText) {
        text = progressText;
      } else if (filterTerms.length) {
        text = `${counts.shown} of ${counts.total} match`;
      } else {
        const parts = [plural(counts.images, 'image')];
        if (counts.videos) parts.push(plural(counts.videos, 'video'));
        if (counts.folders) parts.push(plural(counts.folders, 'folder'));
        if (counts.others) parts.push(plural(counts.others, 'other file'));
        text = parts.join(' · ');
      }
      if (picked.size && !progressText) text += ` · ${picked.size} selected`;
      countEl.textContent = text;
    }

    // ---------------- filter ----------------
    const norm = (str) => str.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

    function setFilter(text) {
      filterText = text;
      filterTerms = norm(text).split(/\s+/).filter(Boolean);
      filterBox.classList.toggle('on', filterTerms.length > 0);
      const keep = items[sel];
      build();
      if (sel < 0 && items.length) select(0, false);
      else if (keep && items.includes(keep)) select(items.indexOf(keep));
    }

    // ---------------- sorting by date taken ----------------
    let datesRun = null;
    function ensureDates() {
      if (datesRun) return datesRun;
      const todo = all.filter((e) => !e.isDir && (e.kind || kindOf(e.name)) && e.taken === undefined);
      if (!todo.length) return Promise.resolve(false);
      datesRun = (async () => {
        let done = 0;
        for (let i = 0; i < todo.length; i += 100) {
          const batch = todo.slice(i, i + 100);
          for (const e of batch) if (e.kind === undefined) e.kind = kindOf(e.name);
          const res = await reader({ op: 'dates', files: batch.map(fileRef) });
          for (const e of batch) {
            const d = res.dates && res.dates[e.name];
            e.taken = d && typeof d.taken === 'number' ? d.taken : null;
          }
          done += batch.length;
          if (todo.length > 100) {
            progressText = `Reading dates… ${done} / ${todo.length}`;
            updateCount();
          }
        }
        progressText = '';
        return true;
      })().finally(() => { datesRun = null; });
      return datesRun;
    }

    function sortByDatesWhenReady() {
      ensureDates().then((changed) => {
        if (!changed || settings.sortKey !== 'taken') {
          updateCount();
          return;
        }
        const keep = items[sel];
        build();
        if (keep && items.includes(keep)) select(items.indexOf(keep));
      });
    }

    // ---------------- the last picture seen in each folder ----------------
    const LAST_KEY = 'lastSeen';
    let lastTimer = null;
    function rememberLast(e) {
      clearTimeout(lastTimer);
      lastTimer = setTimeout(async () => {
        if (!store) return;
        try {
          const list = ((await store.get(LAST_KEY))[LAST_KEY] || []).filter((x) => x[0] !== folderPath);
          list.unshift([folderPath, e.name]);
          await store.set({ [LAST_KEY]: list.slice(0, 300) });
        } catch (err) { /* extension reloaded */ }
      }, 400);
    }

    async function lastSeen() {
      if (!store) return null;
      try {
        const hit = ((await store.get(LAST_KEY))[LAST_KEY] || []).find((x) => x[0] === folderPath);
        return hit ? hit[1] : null;
      } catch (err) {
        return null;
      }
    }

    // ---------------- grid ----------------
    function renderCrumbs() {
      const frag = document.createDocumentFragment();
      const link = (href, text) => {
        const a = document.createElement('a');
        a.href = href;
        a.textContent = text;
        return a;
      };
      let acc = 'file:///';
      frag.append(link(acc, '/'));
      for (const s of segs) {
        acc += s + '/';
        const sep = document.createElement('span');
        sep.className = 'sl';
        sep.textContent = '›';
        frag.append(sep, link(acc, safeDecode(s)));
      }
      crumbs.replaceChildren(frag);
      requestAnimationFrame(() => { crumbs.scrollLeft = crumbs.scrollWidth; });
    }
    new ResizeObserver(() => { crumbs.scrollLeft = crumbs.scrollWidth; }).observe(crumbs);

    function renderSortDir() {
      const asc = settings.sortDir > 0;
      sortDirBtn.innerHTML = asc ? ICON.sortAsc : ICON.sortDesc;
      sortDirBtn.title = asc ? 'Ascending (click to reverse)' : 'Descending (click to reverse)';
    }

    function setThumbSize(v, persist = true) {
      v = Math.max(80, Math.min(320, Math.round(v / 10) * 10));
      settings.thumbSize = v;
      app.style.setProperty('--ts', v + 'px');
      sizeRange.value = String(v);
      if (persist) saveSettings({ thumbSize: v });
    }

    function build() {
      const keepCur = viewerOpen ? images[cur] : null;
      const keepFocus = items[sel];
      const visible = all.filter((e) => settings.showHidden || !e.name.startsWith('.'));
      for (const e of visible) if (!e.isDir && e.kind === undefined) e.kind = kindOf(e.name);
      const match = (e) => !filterTerms.length || filterTerms.every((t) => norm(e.name).includes(t));
      const allFolders = visible.filter((e) => e.isDir);
      const allMedia = visible.filter((e) => !e.isDir && e.kind);
      const folders = allFolders.filter(match).sort((a, b) => collator.compare(a.name, b.name));
      const key = settings.sortKey;
      const dir = settings.sortDir;
      const taken = (e) => (typeof e.taken === 'number' ? e.taken : e.mtime * 1000);
      images = allMedia.filter(match).sort((a, b) => {
        let r = 0;
        if (key === 'mtime') r = a.mtime - b.mtime;
        else if (key === 'taken') r = taken(a) - taken(b);
        else if (key === 'size') r = a.size - b.size;
        else if (key === 'type') r = collator.compare(extOf(a.name), extOf(b.name));
        return (r || collator.compare(a.name, b.name)) * dir;
      });
      images.forEach((e, i) => { e.idx = i; });
      items = folders.concat(images);
      const shown = new Set(items);
      for (const e of [...picked]) if (!shown.has(e)) picked.delete(e);
      counts = {
        images: allMedia.filter((e) => e.kind !== 'video').length,
        videos: allMedia.filter((e) => e.kind === 'video').length,
        folders: allFolders.length,
        others: visible.filter((e) => !e.isDir && !e.kind).length,
        shown: items.length,
        total: allFolders.length + allMedia.length,
      };
      renderGrid();
      sel = -1;
      if (keepFocus && shown.has(keepFocus)) select(items.indexOf(keepFocus), false);
      stripBuilt = false;
      if (viewerOpen && images.length) {
        cur = keepCur && images.includes(keepCur) ? images.indexOf(keepCur) : Math.min(cur, images.length - 1);
        buildStrip();
        markStrip(false);
        vpos.textContent = `${cur + 1} / ${images.length}`;
      }
      updateCount();
    }

    function renderGrid() {
      tileObserver.disconnect();
      const frag = document.createDocumentFragment();
      gridIndex = new Map();
      items.forEach((e, i) => {
        gridIndex.set(e, i);
        const t = document.createElement('a');
        t.className = 'tile ' + (e.isDir ? 'folder' : 'image');
        if (picked.has(e)) t.classList.add('picked');
        t.dataset.i = String(i);
        // middle-click opens the plain file (RAW and HEIC: the viewer, as Chrome would only download them)
        t.href = e.isDir ? e.url : e.kind === 'raw' || e.kind === 'heic' ? pageFolder + viewHash(e.name) : e.url + '#raw';
        t.draggable = false;
        t.title = e.isDir ? e.name : [e.name, e.sizeText, e.dateText].filter(Boolean).join('\n');
        const box = document.createElement('div');
        box.className = 'thumb';
        if (e.isDir) {
          box.innerHTML = ICON.folder;
        } else {
          const im = document.createElement('img');
          im.loading = 'lazy';
          im.decoding = 'async';
          im.alt = '';
          im.draggable = false;
          im.addEventListener('error', () => {
            if (!im.getAttribute('src')) return;
            e.thumbState = 'broken';
            t.classList.add('broken');
          });
          box.append(im);
          if (e.kind !== 'image') {
            const b = document.createElement('span');
            b.className = 'badge' + (e.kind === 'video' ? ' video' : '');
            b.textContent = badgeText(e);
            box.append(b);
          }
          if (e.thumbState === 'broken') {
            t.classList.add('broken');
          } else if (e.thumbSrc) {
            im.src = e.thumbSrc;
          } else if (!wantsReader(e)) {
            e.thumbSrc = e.url;
            e.thumbState = 'ready';
            im.src = e.url;
          } else {
            box.classList.add('pending');
            tileObserver.observe(t);
          }
        }
        const cap = document.createElement('div');
        cap.className = 'cap';
        cap.textContent = e.name;
        t.append(box, cap);
        frag.append(t);
      });
      grid.replaceChildren(frag);
      emptyMsg.textContent = filterTerms.length ? `Nothing here matches “${filterText.trim()}”.` : 'No pictures, videos or folders here.';
      emptyMsg.hidden = items.length > 0;
    }

    function select(i, scroll = true) {
      const old = grid.children[sel];
      if (old) old.classList.remove('sel');
      sel = i;
      const t = grid.children[i];
      if (!t) return;
      t.classList.add('sel');
      if (scroll) t.scrollIntoView({ block: 'nearest' });
      if (!viewerOpen) scheduleInfo();
    }

    function columns() {
      const tiles = grid.children;
      if (tiles.length < 2) return 1;
      const top = tiles[0].offsetTop;
      let c = 1;
      while (c < tiles.length && tiles[c].offsetTop === top) c++;
      return c;
    }

    function activate(i) {
      const e = items[i];
      if (!e) return;
      if (e.isDir) location.href = e.url;
      else openViewer(e.idx, true);
    }

    function goUp() {
      if (segs.length) location.href = new URL('../', location.href.split('#')[0]).href;
    }

    function togglePopover(show = popover.hidden) {
      popover.hidden = !show;
      optionsBtn.classList.toggle('on', show);
      if (!show) return;
      closeMenu();
      refreshCacheSize();
      for (const el of popover.querySelectorAll('[data-opt]')) {
        const k = el.dataset.opt;
        if (el.type === 'checkbox') el.checked = !!settings[k];
        else el.value = String(settings[k]);
      }
    }

    function setPlain(on) {
      togglePopover(false);
      app.hidden = on;
      backBtn.hidden = !on;
      hideListing.disabled = on;
      document.title = on ? originalTitle : folderName;
    }

    // ---------------- viewer ----------------
    function buildStrip() {
      stripObserver.disconnect();
      const frag = document.createDocumentFragment();
      stripIndex = new Map();
      images.forEach((e, i) => {
        stripIndex.set(e, i);
        const b = document.createElement('button');
        b.className = 'sthumb';
        b.dataset.i = String(i);
        b.title = e.name;
        b.tabIndex = -1;
        const im = document.createElement('img');
        im.loading = 'lazy';
        im.decoding = 'async';
        im.alt = '';
        im.draggable = false;
        im.addEventListener('error', () => { if (im.getAttribute('src')) b.classList.add('broken'); });
        b.append(im);
        if (e.thumbState === 'broken') {
          b.classList.add('broken');
        } else if (e.thumbSrc) {
          im.src = e.thumbSrc;
        } else if (!wantsReader(e)) {
          e.thumbSrc = e.url;
          e.thumbState = 'ready';
          im.src = e.url;
        } else {
          b.classList.add('pending');
          stripObserver.observe(b);
        }
        frag.append(b);
      });
      track.replaceChildren(frag);
      stripBuilt = true;
    }

    function markStrip(smooth) {
      const old = track.querySelector('.sthumb.cur');
      if (old) old.classList.remove('cur');
      const b = track.children[cur];
      if (!b) return;
      b.classList.add('cur');
      if (strip.hidden) return;
      const left = b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2;
      strip.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' });
    }

    function openViewer(idx, push) {
      if (!images.length) return;
      togglePopover(false);
      if (!stripBuilt) buildStrip();
      strip.hidden = !settings.filmstrip;
      btnStrip.classList.toggle('on', settings.filmstrip);
      const wasOpen = viewerOpen;
      browser.hidden = true;
      viewer.hidden = false;
      viewerOpen = true;
      app.classList.add('viewing');
      closeMenu();
      if (push) {
        history.pushState({ filmstripViewer: true }, '', viewHash(images[idx].name));
        pushedHistory = true;
      }
      show(idx, wasOpen);
      stage.focus({ preventScroll: true });
      poke();
    }

    function closeViewer(fromPopstate = false) {
      if (!viewerOpen || busy) return;
      if (editing) cancelEdit();
      stopSlideshow();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      if (isVideo()) photo.pause();
      closeMenu();
      viewerOpen = false;
      viewer.hidden = true;
      browser.hidden = false;
      app.classList.remove('viewing');
      document.title = folderName;
      const e = images[cur];
      if (e) select(items.indexOf(e));
      scheduleInfo();
      if (!fromPopstate) {
        if (pushedHistory) {
          pushedHistory = false;
          history.back();
        } else {
          history.replaceState(null, '', location.pathname);
        }
      }
      grid.focus({ preventScroll: true });
    }

    const isVideo = () => !!photo && photo.tagName === 'VIDEO';
    const fullKept = [];

    /** A URL Chrome can show for a picture: the file itself, or for RAW and HEIC files a
     *  JPEG made by the background reader (the last few are kept). */
    function fullSource(e) {
      if (e.kind === 'image') return Promise.resolve(e.url);
      if (e.fullSrc) return Promise.resolve(e.fullSrc);
      if (!e.fullPromise) {
        e.fullPromise = reader({ op: 'full', file: fileRef(e) }).then((r) => {
          if (!r || !r.b64) throw new Error((r && r.error) || 'no picture');
          e.fullSrc = blobUrl(r);
          fullKept.push(e);
          while (fullKept.length > 6) {
            const old = fullKept.shift();
            if (old !== images[cur] && old.fullSrc) {
              URL.revokeObjectURL(old.fullSrc);
              old.fullSrc = null;
            }
          }
          return e.fullSrc;
        }).finally(() => { e.fullPromise = null; });
      }
      return e.fullPromise;
    }

    function showFailed(e, why) {
      shownIdx = -1;
      photo.hidden = true;
      msg.textContent = why ? `Can't show “${e.name}”: ${why}.` : `Chrome can't display “${e.name}”.`;
      msg.hidden = false;
    }

    function showVideo(e, idx, token) {
      const v = document.createElement('video');
      v.className = 'photo';
      v.controls = true;
      v.preload = 'metadata';
      v.playsInline = true;
      v.draggable = false;
      v.addEventListener('loadedmetadata', () => {
        if (token !== loadToken) return;
        nat = { w: v.videoWidth || 640, h: v.videoHeight || 360 };
        if (Number.isFinite(v.duration)) e.duration = v.duration;
        photo.replaceWith(v);
        photo = v;
        msg.hidden = true;
        rot = 0;
        fx = 1;
        fy = 1;
        shownIdx = idx;
        fitMode = true;
        layout();
        vmeta.textContent = [`${nat.w} × ${nat.h}`, fmtDuration(e.duration), e.sizeText, e.dateText].filter(Boolean).join('  ·  ');
        showThumb(e);
        if (slideshowOn) scheduleSlide();
        preload(idx);
      }, { once: true });
      v.addEventListener('error', () => {
        if (token !== loadToken) return;
        showFailed(e, "Chrome can't play this video");
        if (slideshowOn) scheduleSlide();
      }, { once: true });
      v.src = e.url;
    }

    function show(idx, smooth = true) {
      if (!images.length) return;
      if (editing) cancelEdit();
      idx = Math.max(0, Math.min(images.length - 1, idx));
      cur = idx;
      const e = images[idx];
      vname.textContent = e.name;
      vpos.textContent = `${idx + 1} / ${images.length}`;
      vmeta.textContent = [e.sizeText, e.dateText].filter(Boolean).join('  ·  ');
      btnPrev.disabled = idx === 0;
      btnNext.disabled = idx === images.length - 1;
      const plainOk = e.kind === 'image' || e.kind === 'video';
      btnOriginal.disabled = !plainOk;
      btnOriginal.title = plainOk ? 'Open the original in a new tab' : `Chrome can’t show .${extOf(e.name).toUpperCase()} files by itself`;
      document.title = `${e.name} — ${folderName}`;
      const h = viewHash(e.name);
      if (location.hash !== h) history.replaceState(history.state, '', h);
      markStrip(smooth);
      rememberLast(e);
      scheduleInfo();
      clearTimeout(slideTimer);
      if (isVideo()) photo.pause();

      const token = ++loadToken;
      if (e.kind === 'video') {
        showVideo(e, idx, token);
        return;
      }
      const im = new Image();
      im.className = 'photo';
      im.alt = e.name;
      im.draggable = false;
      im.decoding = 'async';
      const finish = (ok) => {
        if (token !== loadToken) return;      // user already moved on
        if (ok) {
          const w = im.naturalWidth;
          const hh = im.naturalHeight;
          if (w && hh) {
            nat = { w, h: hh };
          } else {
            const r = stage.getBoundingClientRect();
            nat = { w: Math.round(r.width * dpr()) || 800, h: Math.round(r.height * dpr()) || 600 };
          }
          photo.replaceWith(im);
          photo = im;
          msg.hidden = true;
          rot = 0;
          fx = 1;
          fy = 1;
          shownIdx = idx;
          fitMode = true;
          layout();
          const dimText = w && hh ? `${w} × ${hh}${e.kind === 'raw' ? ' preview' : ''}` : '';
          vmeta.textContent = [dimText, e.sizeText, e.dateText].filter(Boolean).join('  ·  ');
        } else {
          showFailed(e);
        }
        if (slideshowOn) scheduleSlide();
        preload(idx);
      };
      const start = (src) => {
        im.src = src;
        im.decode().then(() => finish(true), () => finish(im.naturalWidth > 0));
      };
      if (e.kind === 'image') {
        start(e.url);
        return;
      }
      const wait = setTimeout(() => {                    // RAW/HEIC: say so if it takes a moment
        if (token !== loadToken) return;
        photo.hidden = true;
        msg.textContent = `Opening “${e.name}”…`;
        msg.hidden = false;
      }, 250);
      fullSource(e).then((src) => {
        clearTimeout(wait);
        if (token === loadToken) start(src);
      }, (err) => {
        clearTimeout(wait);
        if (token !== loadToken) return;
        showFailed(e, String((err && err.message) || err));
        if (slideshowOn) scheduleSlide();
      });
    }

    function preload(idx) {
      preloads.length = 0;
      for (const j of [idx + 1, idx - 1, idx + 2]) {
        const e = images[j];
        if (!e || e.kind === 'video') continue;
        if (e.kind !== 'image') {
          if (j === idx + 1) fullSource(e).catch(() => {});   // convert the next RAW/HEIC early
          continue;
        }
        const p = new Image();
        p.decoding = 'async';
        p.src = e.url;
        preloads.push(p);
      }
    }

    // geometry: scale is in device pixels per image pixel, so 100% = 1:1 pixels
    const dims = () => (rot % 180 ? { w: nat.h, h: nat.w } : nat);

    function fitScale() {
      const r = stage.getBoundingClientRect();
      const pad = editing ? 32 : 0;            // room for the crop handles
      const aw = r.width - 2 * pad;
      const ah = r.height - 2 * pad;
      if (aw <= 0 || ah <= 0) return 1;
      const d = dims();
      const s = Math.min((aw * dpr()) / d.w, (ah * dpr()) / d.h);
      return editing ? Math.min(s, 16) : Math.min(1, s);   // small images are enlarged only for cropping
    }

    function layout() {
      if (fitMode) {
        scale = fitScale();
        tx = 0;
        ty = 0;
      }
      clampPan();
      apply();
      if (editing) renderCrop();
    }

    function clampPan() {
      const r = stage.getBoundingClientRect();
      const d = dims();
      const k = scale / dpr();
      const mx = Math.max(0, (d.w * k - r.width) / 2);
      const my = Math.max(0, (d.h * k - r.height) / 2);
      tx = Math.min(mx, Math.max(-mx, tx));
      ty = Math.min(my, Math.max(-my, ty));
      stage.classList.toggle('can-pan', mx > 0.5 || my > 0.5);
    }

    function apply() {
      const k = scale / dpr();
      photo.style.width = nat.w + 'px';
      photo.style.height = nat.h + 'px';
      photo.style.transform =
        `translate(-50%, -50%) translate(${tx}px, ${ty}px) scale(${fx}, ${fy}) rotate(${rot}deg) scale(${k})`;
      photo.classList.toggle('pixelated', scale >= 3);
      zoomLabel.textContent = Math.round(scale * 100) + '%';
      btnFit.classList.toggle('on', fitMode);
    }

    const minScale = () => Math.min(fitScale(), 1) / 4;

    function zoomTo(s, cx = 0, cy = 0) {          // cx, cy: point relative to the stage centre
      if (isVideo()) return;
      s = Math.max(minScale(), Math.min(20, s));
      const k = s / scale;
      tx = cx - k * (cx - tx);
      ty = cy - k * (cy - ty);
      scale = s;
      fitMode = false;
      clampPan();
      apply();
    }

    const STEPS = [0.05, 0.1, 0.15, 0.2, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 20];
    function zoomStep(dir, cx = 0, cy = 0) {
      const next = dir > 0
        ? STEPS.find((v) => v > scale * 1.001)
        : [...STEPS].reverse().find((v) => v < scale / 1.001);
      if (next) zoomTo(next, cx, cy);
    }

    function setFit() {
      fitMode = true;
      layout();
    }

    function toggleZoom(cx = 0, cy = 0) {
      if (isVideo()) return;
      if (!fitMode) setFit();
      else zoomTo(scale < 0.999 ? 1 : 2, cx, cy);
    }

    function rotate(deg) {
      if (isVideo()) return;
      rot = (rot + (fx * fy > 0 ? deg : -deg) + 360) % 360;   // always turns the way it looks on screen
      layout();
    }

    function stagePoint(ev) {
      const r = stage.getBoundingClientRect();
      return { x: ev.clientX - r.left - r.width / 2, y: ev.clientY - r.top - r.height / 2 };
    }

    function pan(dx, dy) {
      if (isVideo()) return;
      tx += dx;
      ty += dy;
      fitMode = false;
      clampPan();
      apply();
    }

    function step(d) {
      if (!images.length || editing || busy) return;
      const j = Math.max(0, Math.min(images.length - 1, cur + d));
      if (j !== cur) show(j);
    }

    let slideshowOn = false;
    function scheduleSlide() {
      clearTimeout(slideTimer);
      if (!slideshowOn) return;
      const next = () => { if (slideshowOn) show(cur + 1 < images.length ? cur + 1 : 0); };
      if (isVideo() && shownIdx === cur) {      // play a video through, then move on
        const v = photo;
        v.muted = true;
        v.addEventListener('ended', () => { if (photo === v) next(); }, { once: true });
        v.play().catch(() => { slideTimer = setTimeout(next, settings.slideshowSec * 1000); });
        return;
      }
      slideTimer = setTimeout(next, settings.slideshowSec * 1000);
    }

    function startSlideshow() {
      slideshowOn = true;
      btnShow.classList.add('on');
      btnShow.innerHTML = ICON.pause;
      btnShow.title = 'Stop slideshow (S)';
      scheduleSlide();
    }

    function stopSlideshow() {
      slideshowOn = false;
      clearTimeout(slideTimer);
      slideTimer = null;
      btnShow.classList.remove('on');
      btnShow.innerHTML = ICON.play;
      btnShow.title = 'Slideshow (S)';
    }

    function toggleSlideshow() {
      if (slideshowOn) stopSlideshow();
      else startSlideshow();
    }

    function playPause() {
      if (!isVideo()) return false;
      if (photo.paused) photo.play().catch(() => {});
      else photo.pause();
      return true;
    }

    function toggleStrip() {
      settings.filmstrip = !settings.filmstrip;
      saveSettings({ filmstrip: settings.filmstrip });
      strip.hidden = !settings.filmstrip;
      btnStrip.classList.toggle('on', settings.filmstrip);
      if (settings.filmstrip) markStrip(false);
    }

    function toggleFullscreen() {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else document.documentElement.requestFullscreen().catch(() => {});
    }

    function poke() {
      viewer.classList.remove('idle');
      clearTimeout(idleTimer);
      if (viewer.classList.contains('fs')) idleTimer = setTimeout(() => viewer.classList.add('idle'), 2500);
    }

    function openOriginal() {
      const e = images[cur];
      if (e) window.open(e.url + '#raw', '_blank');
    }

    // ---------------- editing: crop, rotate, flip, resize ----------------
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const MIN_CROP = 2;

    function outputFormat(name) {
      const x = extOf(name);
      if (JPEG_EXT.has(x)) return { type: 'image/jpeg', ext: '', sameType: true };
      if (x === 'png' || x === 'apng') return { type: 'image/png', ext: '', sameType: true };
      if (x === 'webp') return { type: 'image/webp', ext: '', sameType: true };
      return { type: 'image/png', ext: '.png', sameType: false };   // GIF, BMP, ICO, SVG, AVIF… → PNG copy
    }

    function imgRect() {                       // where the (rotated) image sits on the stage, in CSS px
      const r = stage.getBoundingClientRect();
      const d = dims();
      const k = scale / dpr();
      return { left: r.width / 2 + tx - (d.w * k) / 2, top: r.height / 2 + ty - (d.h * k) / 2, k, sx: r.left, sy: r.top };
    }

    function toImg(ev) {                       // pointer position in displayed-image pixels
      const ir = imgRect();
      return { x: (ev.clientX - ir.sx - ir.left) / ir.k, y: (ev.clientY - ir.sy - ir.top) / ir.k };
    }

    function enterEdit() {
      if (!viewerOpen || editing || busy || cur < 0 || shownIdx !== cur) return;
      if (images[cur].kind !== 'image') {
        toast(images[cur].kind === 'video' ? "Videos can't be edited here."
          : 'Editing works for pictures Chrome opens itself, like JPEG, PNG and WebP.');
        return;
      }
      stopSlideshow();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      togglePopover(false);
      const e = images[cur];
      const fmt = outputFormat(e.name);
      editing = true;
      fx = 1;
      fy = 1;
      const d = dims();
      edit = { startRot: rot, crop: { x: 0, y: 0, w: d.w, h: d.h }, ratio: null, portrait: d.h > d.w, sameType: fmt.sameType };
      viewer.classList.add('editing');
      vbar.hidden = true;
      ebar.hidden = false;
      strip.hidden = true;
      cropEl.hidden = false;
      aspectSel.value = 'free';
      resizeSel.value = '0';
      ename.textContent = e.name;
      btnOverwrite.title = fmt.sameType
        ? 'Replace the original file'
        : `Can't write ${extOf(e.name).toUpperCase()} files. Save copy makes a PNG.`;
      fitMode = true;
      layout();
      stage.focus({ preventScroll: true });
    }

    function exitEdit() {
      editing = false;
      edit = null;
      cdrag = null;
      viewer.classList.remove('editing');
      ebar.hidden = true;
      vbar.hidden = false;
      cropEl.hidden = true;
      strip.hidden = !settings.filmstrip;
      fitMode = true;
      layout();
      if (settings.filmstrip) markStrip(false);
    }

    function cancelEdit() {
      if (!editing || busy) return;
      rot = edit.startRot;
      fx = 1;
      fy = 1;
      exitEdit();
    }

    function resetEdit() {
      rot = 0;
      fx = 1;
      fy = 1;
      const d = dims();
      edit.crop = { x: 0, y: 0, w: d.w, h: d.h };
      edit.ratio = null;
      edit.portrait = d.h > d.w;
      aspectSel.value = 'free';
      resizeSel.value = '0';
      fitMode = true;
      layout();
    }

    function renderCrop() {
      if (!editing || !edit) return;
      const ir = imgRect();
      const c = edit.crop;
      cbox.style.left = ir.left + c.x * ir.k + 'px';
      cbox.style.top = ir.top + c.y * ir.k + 'px';
      cbox.style.width = Math.max(1, c.w * ir.k) + 'px';
      cbox.style.height = Math.max(1, c.h * ir.k) + 'px';
      updateEditInfo();
    }

    function cropPixels() {                    // whole-pixel crop rectangle
      const d = dims();
      const c = edit.crop;
      const x = clamp(Math.round(c.x), 0, d.w - 1);
      const y = clamp(Math.round(c.y), 0, d.h - 1);
      const w = clamp(Math.round(c.x + c.w) - x, 1, d.w - x);
      let h = clamp(Math.round(c.y + c.h) - y, 1, d.h - y);
      if (edit.ratio) h = clamp(Math.round(w / edit.ratio), 1, d.h - y);
      return { x, y, w, h };
    }

    function outputSize(c) {
      const long = Number(resizeSel.value) || 0;
      const m = Math.max(c.w, c.h);
      if (!long || m <= long) return { w: c.w, h: c.h };
      const f = long / m;
      return { w: Math.max(1, Math.round(c.w * f)), h: Math.max(1, Math.round(c.h * f)) };
    }

    function updateEditInfo() {
      if (!edit) return;
      const d = dims();
      const c = cropPixels();
      const o = outputSize(c);
      const changed = rot !== 0 || fx !== 1 || fy !== 1 || c.w !== d.w || c.h !== d.h || o.w !== c.w;
      einfo.textContent = busy
        ? 'Saving…'
        : `${o.w} × ${o.h} px` + (o.w !== c.w ? `  (resized from ${c.w} × ${c.h})` : '');
      btnSaveCopy.disabled = !changed;
      btnOverwrite.disabled = !changed || !edit.sameType;
    }

    function fixCrop() {                       // keep the box inside the image
      const d = dims();
      const c = edit.crop;
      const w = clamp(c.w, Math.min(MIN_CROP, d.w), d.w);
      const h = clamp(c.h, Math.min(MIN_CROP, d.h), d.h);
      edit.crop = { x: clamp(c.x, 0, d.w - w), y: clamp(c.y, 0, d.h - h), w, h };
    }

    function moveCrop(c0, dx, dy) {
      const d = dims();
      edit.crop = { x: clamp(c0.x + dx, 0, d.w - c0.w), y: clamp(c0.y + dy, 0, d.h - c0.h), w: c0.w, h: c0.h };
    }

    function nudge(dx, dy) {
      moveCrop({ ...edit.crop }, dx, dy);
      renderCrop();
    }

    function dragFrom(a, p) {                  // box from fixed corner a towards the pointer
      const d = dims();
      const sx = p.x < a.x ? -1 : 1;
      const sy = p.y < a.y ? -1 : 1;
      const maxW = sx > 0 ? d.w - a.x : a.x;
      const maxH = sy > 0 ? d.h - a.y : a.y;
      let w = Math.abs(p.x - a.x);
      let h = Math.abs(p.y - a.y);
      const r = edit.ratio;
      if (r) {
        if (w / r > h) h = w / r; else w = h * r;
        if (w > maxW) { w = maxW; h = w / r; }
        if (h > maxH) { h = maxH; w = h * r; }
      } else {
        w = Math.min(w, maxW);
        h = Math.min(h, maxH);
      }
      w = Math.max(w, MIN_CROP);
      h = Math.max(h, MIN_CROP);
      edit.crop = { x: sx > 0 ? a.x : a.x - w, y: sy > 0 ? a.y : a.y - h, w, h };
    }

    function resizeCorner(c0, handle, p) {
      const ax = handle.includes('w') ? c0.x + c0.w : c0.x;   // the opposite corner stays put
      const ay = handle.includes('n') ? c0.y + c0.h : c0.y;
      dragFrom({ x: ax, y: ay }, p);
    }

    function resizeEdge(c0, handle, p) {
      const d = dims();
      const r = edit.ratio;
      let { x, y, w, h } = c0;
      if (handle === 'e' || handle === 'w') {
        if (handle === 'e') {
          w = clamp(p.x - c0.x, MIN_CROP, d.w - c0.x);
        } else {
          const x1 = c0.x + c0.w;
          w = clamp(x1 - p.x, MIN_CROP, x1);
          x = x1 - w;
        }
        if (r) {                               // keep the ratio, growing around the vertical centre
          const cy = c0.y + c0.h / 2;
          const maxH = 2 * Math.min(cy, d.h - cy);
          h = w / r;
          if (h > maxH) {
            h = maxH;
            const nw = h * r;
            if (handle === 'w') x += w - nw;
            w = nw;
          }
          y = cy - h / 2;
        }
      } else {
        if (handle === 's') {
          h = clamp(p.y - c0.y, MIN_CROP, d.h - c0.y);
        } else {
          const y1 = c0.y + c0.h;
          h = clamp(y1 - p.y, MIN_CROP, y1);
          y = y1 - h;
        }
        if (r) {
          const cx = c0.x + c0.w / 2;
          const maxW = 2 * Math.min(cx, d.w - cx);
          w = h * r;
          if (w > maxW) {
            w = maxW;
            const nh = w / r;
            if (handle === 'n') y += h - nh;
            h = nh;
          }
          x = cx - w / 2;
        }
      }
      edit.crop = { x, y, w, h };
    }

    function fitInside(r, box) {               // largest box with ratio r, centred in `box`
      let w = box.w;
      let h = w / r;
      if (h > box.h) { h = box.h; w = h * r; }
      return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
    }

    function applyAspect() {
      if (!edit) return;
      const v = aspectSel.value;
      const d = dims();
      if (v === 'free') {
        edit.ratio = null;
        renderCrop();
        return;
      }
      let r;
      if (v === 'orig') {
        r = d.w / d.h;
      } else {
        const [a, b] = v.split(':').map(Number);
        edit.portrait = edit.crop.h > edit.crop.w;
        r = edit.portrait ? b / a : a / b;
      }
      edit.ratio = r;
      edit.crop = fitInside(r, edit.crop);
      renderCrop();
    }

    function swapAspect() {
      if (!edit || !edit.ratio) return;
      const d = dims();
      const c = edit.crop;
      edit.ratio = 1 / edit.ratio;
      edit.portrait = !edit.portrait;
      let w = c.h;
      let h = c.w;
      if (w > d.w) { w = d.w; h = w / edit.ratio; }
      if (h > d.h) { h = d.h; w = h * edit.ratio; }
      const cx = c.x + c.w / 2;
      const cy = c.y + c.h / 2;
      edit.crop = { x: clamp(cx - w / 2, 0, d.w - w), y: clamp(cy - h / 2, 0, d.h - h), w, h };
      renderCrop();
    }

    function editRotate(dir) {                 // +1 clockwise, -1 counter-clockwise, as seen on screen
      if (!edit) return;
      const d = dims();
      const c = edit.crop;
      edit.crop = dir > 0
        ? { x: d.h - c.y - c.h, y: c.x, w: c.h, h: c.w }
        : { x: c.y, y: d.w - c.x - c.w, w: c.h, h: c.w };
      if (edit.ratio) {
        edit.ratio = 1 / edit.ratio;
        edit.portrait = !edit.portrait;
      }
      rotate(90 * dir);                        // also re-fits and redraws the box
    }

    function editFlip(axis) {
      if (!edit) return;
      const d = dims();
      const c = edit.crop;
      if (axis === 'x') {
        fx = -fx;
        edit.crop = { ...c, x: d.w - c.x - c.w };
      } else {
        fy = -fy;
        edit.crop = { ...c, y: d.h - c.y - c.h };
      }
      apply();
      renderCrop();
    }

    function setBusy(on) {
      busy = on;
      ebar.classList.toggle('busy', on);
      updateEditInfo();
    }

    // Decode the original file (never the on-screen <img>: Chrome won't let pages read
    // pixels from file:// images) and redo the on-screen transform on a canvas.
    async function decodeFile(file) {
      try {
        return await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch (err) {
        const url = URL.createObjectURL(file);
        try {
          const im = new Image();
          im.src = url;
          await im.decode();
          return await createImageBitmap(im);
        } finally {
          URL.revokeObjectURL(url);
        }
      }
    }

    async function renderEdit(file) {
      const bmp = await decodeFile(file);
      const w = nat.w;
      const h = nat.h;
      const W = rot % 180 ? h : w;
      const H = rot % 180 ? w : h;
      const c = cropPixels();
      let canvas = new OffscreenCanvas(c.w, c.h);
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = bmp.width !== w || bmp.height !== h;   // 1:1 copy unless sizes differ
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(-c.x, -c.y);
      ctx.translate(W / 2, H / 2);
      ctx.scale(fx, fy);
      ctx.rotate((rot * Math.PI) / 180);
      ctx.drawImage(bmp, -w / 2, -h / 2, w, h);
      bmp.close();
      const o = outputSize(c);
      if (o.w !== c.w || o.h !== c.h) {
        const small = await createImageBitmap(canvas, { resizeWidth: o.w, resizeHeight: o.h, resizeQuality: 'high' });
        canvas = new OffscreenCanvas(o.w, o.h);
        canvas.getContext('2d').drawImage(small, 0, 0);
        small.close();
      }
      return canvas;
    }

    async function withExif(blob, srcFile, w, h) {
      if (typeof FilmstripExif === 'undefined') return blob;
      try {
        const head = new Uint8Array(await srcFile.slice(0, 512 * 1024).arrayBuffer());
        const seg = FilmstripExif.extract(head);
        if (!seg) return blob;
        const bytes = FilmstripExif.insert(new Uint8Array(await blob.arrayBuffer()), FilmstripExif.patch(seg, w, h));
        return new Blob([bytes], { type: blob.type });
      } catch (err) {
        return blob;                           // metadata is a bonus; never fail the save over it
      }
    }

    async function freeName(dir, name, newExt) {
      const dot = name.lastIndexOf('.');
      const stem = (dot > 0 ? name.slice(0, dot) : name).replace(/-edited(-\d+)?$/, '');
      const ext = newExt || (dot > 0 ? name.slice(dot) : '');
      for (let n = 1; n < 10000; n++) {
        const candidate = `${stem}-edited${n > 1 ? '-' + n : ''}${ext}`;
        if (all.some((x) => x.name === candidate)) continue;
        try {
          await dir.getFileHandle(candidate);
        } catch (err) {
          if (err && err.name === 'NotFoundError') return candidate;
          if (err && err.name === 'TypeMismatchError') continue;
          throw err;
        }
      }
      throw new Error('No free file name');
    }

    function formatSize(n) {
      if (n < 1024) return n + ' B';
      const units = ['kB', 'MB', 'GB'];
      let v = n / 1024;
      let u = 0;
      while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
      return (v < 100 ? v.toFixed(1) : String(Math.round(v))) + ' ' + units[u];
    }

    function upsertEntry(name, blob) {
      let entry = all.find((x) => !x.isDir && x.name === name);
      if (!entry) {
        entry = { name, isDir: false };
        all.push(entry);
      }
      const now = new Date();
      entry.url = new URL(encodeURIComponent(name), folderUrl).href + '?v=' + now.getTime();   // dodge the image cache
      entry.size = blob.size;
      entry.mtime = Math.floor(now.getTime() / 1000);
      entry.sizeText = formatSize(blob.size);
      entry.dateText = now.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'medium' });
      return entry;
    }

    function describeError(err) {
      if (!err) return 'Something went wrong.';
      if (err.name === 'NotAllowedError') return "Chrome didn't get permission to write to this folder.";
      if (err.name === 'NotFoundError') return 'The image is no longer in the folder you allowed. It may have been moved or renamed.';
      if (err.name === 'NoModificationAllowedError') return 'The file is read-only or locked by another program.';
      return `${err.name || 'Error'}: ${err.message || err}`;
    }

    async function saveEdit(mode) {
      if (!editing || busy) return;
      const e = images[cur];
      const fmt = outputFormat(e.name);
      if (mode === 'overwrite') {
        if (!fmt.sameType || btnOverwrite.disabled) return;
        const ok = await dialog({
          title: `Replace “${e.name}”?`,
          body: "The original file will be overwritten with the edited picture. This can't be undone.",
          buttons: [{ label: 'Cancel', value: false }, { label: 'Overwrite', value: true, kind: 'danger', default: true }],
        });
        if (!ok) return;
      } else if (btnSaveCopy.disabled) {
        return;
      }
      setBusy(true);
      try {
        const dir = await getFolderAccess();
        if (!dir) return;
        const src = await (await dir.getFileHandle(e.name)).getFile();
        const canvas = await renderEdit(src);
        let blob = await canvas.convertToBlob({
          type: fmt.type,
          quality: fmt.type === 'image/png' ? undefined : settings.jpegQuality / 100,
        });
        if (fmt.type === 'image/jpeg') blob = await withExif(blob, src, canvas.width, canvas.height);
        const name = mode === 'overwrite' ? e.name : await freeName(dir, e.name, fmt.ext);
        const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await writable.write(blob);
        await writable.close();
        const entry = upsertEntry(name, blob);
        setBusy(false);
        exitEdit();
        build();
        if (images.indexOf(entry) < 0) {         // e.g. a hidden file's copy
          settings.showHidden = true;
          build();
        }
        buildStrip();
        show(images.indexOf(entry), false);
        toast(mode === 'overwrite' ? `Saved ${name}` : `Saved a copy as ${name}`);
      } catch (err) {
        setBusy(false);
        await dialog({ title: "Couldn't save", body: describeError(err), buttons: [{ label: 'OK', value: true, kind: 'primary' }] });
      } finally {
        if (busy) setBusy(false);
      }
    }

    // ---------------- folder access (File System Access API) ----------------
    // Chrome only lets a page write files inside a folder the user picked in its own
    // dialog. Picked folders are remembered in IndexedDB; a parent folder covers all
    // folders inside it, so picking ~/Pictures once is enough for every album there.
    function idbStore(mode, fn) {
      return new Promise((resolve, reject) => {
        const open = indexedDB.open('filmstrip-viewer', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('folders', { keyPath: 'path' });
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction('folders', mode);
            const req = fn(tx.objectStore('folders'));
            tx.oncomplete = () => { db.close(); resolve(req && req.result); };
            tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
          } catch (err) {
            db.close();
            reject(err);
          }
        };
      });
    }
    // Not in Incognito: some Chrome builds (seen in 153) crash the whole browser when an
    // off-the-record profile reads a folder handle back from IndexedDB. There the grant
    // simply lasts until the page is closed.
    const incognito = typeof chrome !== 'undefined' && chrome.extension && chrome.extension.inIncognitoContext === true;
    const savedFolders = () => (incognito ? Promise.resolve([])
      : idbStore('readonly', (s) => s.getAll()).then((v) => v || [], () => []));
    const rememberFolder = (path, handle) => (incognito ? Promise.resolve()
      : idbStore('readwrite', (s) => s.put({ path, handle })).catch(() => {}));

    async function permitted(handle, ask) {
      const opts = { mode: 'readwrite' };
      try {
        if ((await handle.queryPermission(opts)) === 'granted') return true;
        return ask && (await handle.requestPermission(opts)) === 'granted';
      } catch (err) {
        return false;
      }
    }

    async function descend(handle, names) {
      try {
        for (const n of names) handle = await handle.getDirectoryHandle(n);
        return handle;
      } catch (err) {
        return null;
      }
    }

    async function holdsEntry(dir, e) {        // is this really the folder of that picture?
      if (!e) return false;
      try {
        const f = await (await dir.getFileHandle(e.name)).getFile();
        return !e.size || f.size === e.size;
      } catch (err) {
        return false;
      }
    }

    async function getFolderAccess(e = images[cur]) {
      if (dirHandle && (await permitted(dirHandle, true)) && (await holdsEntry(dirHandle, e))) return dirHandle;
      const mine = (s) => folderPath === s.path || folderPath.startsWith(s.path.replace(/\/?$/, '/'));
      const saved = (await savedFolders()).filter(mine).sort((a, b) => b.path.length - a.path.length);
      for (const s of saved) {
        if (!(await permitted(s.handle, true))) continue;
        const h = await descend(s.handle, folderPath.slice(s.path.length).split('/').filter(Boolean));
        if (h && (await holdsEntry(h, e))) {
          dirHandle = h;
          return h;
        }
      }
      return pickFolder(e);
    }

    async function pickFolder(e) {
      const parent = segs[0] === 'home' && segsDecoded.length > 3 ? segsDecoded[2] : '';
      const go = await dialog({
        title: 'Allow changes in this folder?',
        body: 'Chrome only lets the viewer save or delete files in a folder you choose yourself.\n\n' +
          `In the next window, choose “${folderName}” (${folderPath})` +
          (parent ? `, or a folder above it such as “${parent}” to allow changes in every folder inside it.` : '.'),
        buttons: [{ label: 'Cancel', value: false }, { label: 'Choose folder…', value: true, kind: 'primary' }],
      });
      if (!go) return null;
      let picked;
      try {
        picked = await window.showDirectoryPicker({ id: 'filmstrip-viewer', mode: 'readwrite', startIn: 'pictures' });
      } catch (err) {
        if (err && err.name === 'AbortError') return null;
        throw err;
      }
      for (let i = segsDecoded.length - 1; i >= 0; i--) {   // where does the picked folder sit on our path?
        if (segsDecoded[i] !== picked.name) continue;
        const h = await descend(picked, segsDecoded.slice(i + 1));
        if (h && (await holdsEntry(h, e))) {
          await rememberFolder('/' + segsDecoded.slice(0, i + 1).join('/'), picked);
          dirHandle = h;
          return h;
        }
      }
      await dialog({
        title: "That folder doesn't match",
        body: `You chose “${picked.name}”, but this picture is in ${folderPath}.\nPlease choose “${folderName}” or a folder above it.`,
        buttons: [{ label: 'OK', value: true, kind: 'primary' }],
      });
      return null;
    }

    // ---------------- dialog and toast ----------------
    /** A modal dialog. `content` adds fields; `validate(value)` may refuse a button (it returns
     *  an error to show, or nothing); a button with `run` acts without closing the dialog. */
    function dialog({ title, body, buttons, content, wide, validate, onOpen }) {
      return new Promise((resolve) => {
        if (modalResolve) modalResolve(modalCancel);
        modalResolve = resolve;
        modalCancel = buttons[0].value;
        modalValidate = validate || null;
        closeMenu();
        mbox.classList.toggle('wide', !!wide);
        modal.querySelector('h3').textContent = title;
        const para = modal.querySelector('p');
        para.textContent = body || '';
        para.hidden = !body;
        mcontent.replaceChildren(...(content ? [content] : []));
        const row = modal.querySelector('.mbtns');
        // Enter picks the default button: one marked `default`, else the primary one, else
        // the first (Cancel). A destructive button is only the default when marked so.
        const def = buttons.find((b) => b.default) || buttons.find((b) => b.kind === 'primary') || buttons[0];
        row.replaceChildren(...buttons.map((b) => {
          const el = document.createElement('button');
          el.textContent = b.label;
          if (b.kind) el.className = b.kind;
          if (b.left) el.classList.add('left');
          if (b === def) el.dataset.default = '';
          const act = async () => {
            if (el.disabled) return;
            if (b.run) {
              b.run();
              return;
            }
            if (b.value !== modalCancel && modalValidate) {
              const check = modalValidate;
              el.disabled = true;
              let problem;
              try {
                problem = await check(b.value);
              } finally {
                el.disabled = false;
              }
              if (modalResolve !== resolve) return;          // closed meanwhile
              if (problem) {
                showModalError(problem);
                return;
              }
            }
            closeModal(b.value);
          };
          buttonActs.set(el, act);
          el.addEventListener('click', (ev) => { if (ev.isTrusted) act(); });
          return el;
        }));
        modal.hidden = false;
        const first = (onOpen && onOpen()) || row.querySelector('[data-default]');
        if (first) first.focus();
      });
    }

    const buttonActs = new WeakMap();      // what each dialog button does (Enter runs it too)
    function pressButton(el) {
      const act = el && buttonActs.get(el);
      if (act) act();
    }

    function showModalError(text) {
      let el = mcontent.querySelector('.merror');
      if (!el) {
        el = document.createElement('div');
        el.className = 'merror';
        mcontent.append(el);
      }
      el.textContent = text;
    }

    const mk = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined) n.textContent = text;
      return n;
    };

    function textField(value, label) {
      const input = mk('input', 'mtext');
      input.type = 'text';
      input.value = value;
      input.spellcheck = false;
      input.autocomplete = 'off';
      if (label) input.setAttribute('aria-label', label);
      return input;
    }

    function closeModal(value) {
      modal.hidden = true;
      mcontent.replaceChildren();
      modalValidate = null;
      const resolve = modalResolve;
      modalResolve = null;
      if (resolve) resolve(value);
      (viewerOpen ? stage : grid).focus({ preventScroll: true });
    }

    function toast(text, action) {
      toastEl.replaceChildren(document.createTextNode(text));
      if (action) {
        const b = document.createElement('button');
        b.textContent = action.label;
        b.addEventListener('click', (ev) => {
          if (!ev.isTrusted) return;
          toastEl.hidden = true;
          action.run();
        });
        toastEl.append(b);
      }
      toastEl.classList.toggle('actionable', !!action);
      toastEl.style.bottom = (viewerOpen && !strip.hidden ? 128 : 24) + 'px';
      toastEl.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toastEl.hidden = true; }, action ? 8000 : 3500);
    }

    // ---------------- the helper program ----------------
    // Changing files (Trash, rename, move, copy, lossless rotation, showing them in the file
    // manager) goes through the small helper program (trash-helper.py), a native messaging
    // host the user installs once: Chrome doesn't let extensions do these things themselves.
    let fileBusy = false;
    const undoStack = [];

    function filePath(e) {
      return (folderPath === '/' ? '' : folderPath) + '/' + e.name;
    }

    async function helper(payload) {
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
        return { ok: false, missing: true, error: 'not running as an extension' };
      }
      try {
        return (await chrome.runtime.sendMessage({ type: 'fsv-native', payload })) || { ok: false, error: 'no answer' };
      } catch (err) {
        return { ok: false, missing: true, error: String((err && err.message) || err) };
      }
    }

    function setupCommand() {
      const id = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;
      return './install-trash-helper.sh' + (id ? ' ' + id : '');
    }

    const errText = (res) => String((res && res.error) || 'Something went wrong.')
      .replace(/^\w+(Error|Exception): /, '').replace(/^\[Errno \d+\] /, '');
    const errLine = (r) => `${baseName(r.path || '')}: ${errText(r)}`;
    const baseName = (path) => path.slice(path.lastIndexOf('/') + 1) || '/';
    const parentOf = (path) => {
      const i = path.lastIndexOf('/');
      return i <= 0 ? '/' : path.slice(0, i);
    };
    const joinPath = (dir, name) => (dir === '/' ? '' : dir) + '/' + name;

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (err) {
        return false;
      }
    }

    async function needHelper(what) {
      const choice = await dialog({
        title: `${what} needs a small helper`,
        body: "Chrome doesn't let extensions change your files outside a folder you pick, or use your Trash. " +
          "A small helper program does that for the viewer. Open a terminal in the extension's folder and run this once:\n\n" +
          setupCommand(),
        buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Copy command', value: 'copy', default: true }],
      });
      if (choice !== 'copy') return;
      if (await copyText(setupCommand())) toast('Command copied. Run it in the extension folder, then try again.');
      else toast(setupCommand());
    }

    const failed = (title, lines) => dialog({ title, body: lines.join('\n'), buttons: [{ label: 'OK', value: true, kind: 'primary' }] });

    /** Run one file operation at a time, never while editing or saving. */
    async function exclusive(fn) {
      if (fileBusy || busy || editing) return undefined;
      fileBusy = true;
      try {
        return await fn();
      } finally {
        fileBusy = false;
      }
    }

    function pushUndo(u) {
      undoStack.push(u);
      if (undoStack.length > 50) undoStack.shift();
    }

    // ---------------- files leaving and coming back ----------------
    function removeEntries(list) {
      if (!list.length) return;
      const gone = new Set(list);
      const curE = viewerOpen ? images[cur] : null;
      const vIdx = cur;
      const focusE = items[sel];
      const gIdx = sel - items.slice(0, Math.max(sel, 0)).filter((e) => gone.has(e)).length;
      for (const e of list) {
        picked.delete(e);
        const i = all.indexOf(e);
        if (i >= 0) all.splice(i, 1);
      }
      build();
      if (viewerOpen) {
        if (!images.length) {
          closeViewer();
          return;
        }
        buildStrip();
        if (curE && !gone.has(curE)) show(images.indexOf(curE), false);
        else show(Math.min(Math.max(vIdx, 0), images.length - 1), false);
      } else if (items.length) {
        if (focusE && !gone.has(focusE) && items.includes(focusE)) select(items.indexOf(focusE));
        else select(Math.min(Math.max(gIdx, 0), items.length - 1));
        anchor = sel;
      } else {
        scheduleInfo();
      }
    }

    function addBack(e, path) {            // a file came back, maybe under a new name
      e.name = baseName(path);
      e.url = new URL(encodeURIComponent(e.name), folderUrl).href + '?v=' + Date.now();
      e.kind = kindOf(e.name);
      if (!all.includes(e)) all.push(e);
    }

    function showRestored(list) {
      if (!list.length) return;
      build();
      if (list.some((e) => !images.includes(e))) {
        if (list.some((e) => e.name.startsWith('.'))) settings.showHidden = true;   // for this visit only
        if (filterTerms.length) {
          filterInput.value = '';
          filterText = '';
          filterTerms = [];
          filterBox.classList.remove('on');
        }
        build();
      }
      if (viewerOpen) {
        buildStrip();
        show(images.indexOf(list[0]), false);
      } else {
        picked.clear();
        if (list.length > 1) for (const e of list) picked.add(e);
        renderPicks();
        select(items.indexOf(list[0]));
      }
    }

    // ---------------- Trash and deleting ----------------
    function deleteFiles(list, permanent) {
      return exclusive(async () => {
        list = list.filter((e) => e && !e.isDir);
        if (!list.length) return;
        const one = list.length === 1 ? list[0] : null;
        try {
          let confirmed = false;
          if (!permanent) {
            const res = one ? await helper({ op: 'trash', path: filePath(one) })
              : await helper({ op: 'trash', paths: list.map(filePath) });
            if (res.ok) {
              const done = one ? [{ entry: one, trashName: res.trashName }]
                : res.results.map((r, i) => (r.trashName ? { entry: list[i], trashName: r.trashName } : null)).filter(Boolean);
              removeEntries(done.map((d) => d.entry));
              if (done.length) pushUndo({ kind: 'trash', items: done });
              toast(one ? `Moved ${one.name} to the Trash` : `Moved ${plural(done.length, 'file')} to the Trash`,
                done.length ? { label: 'Undo', run: undoLast } : undefined);
              const errs = one ? [] : res.results.filter((r) => r.error);
              if (errs.length) await failed(`Couldn't move ${plural(errs.length, 'file')} to the Trash`, errs.map(errLine));
              return;
            }
            if (!res.missing) throw new Error(errText(res));
            const choice = await dialog({
              title: 'Moving to the Trash needs a small helper',
              body: "Chrome doesn't let extensions use your Trash folder by themselves. To make Delete move " +
                'pictures to the Trash, where your file manager can restore them, open a terminal in the ' +
                "extension's folder and run this once:\n\n" + setupCommand() + '\n\n' +
                (one ? 'Or delete this picture permanently instead.' : 'Or delete these files permanently instead.'),
              buttons: [
                { label: 'Cancel', value: 'cancel' },
                { label: 'Copy command', value: 'copy', default: true },
                { label: 'Delete permanently', value: 'delete', kind: 'danger' },
              ],
            });
            if (choice === 'copy') {
              if (await copyText(setupCommand())) toast('Command copied. Run it in the extension folder, then press Delete again.');
              else toast(setupCommand());
              return;
            }
            if (choice !== 'delete') return;
            confirmed = true;
          }
          if (!confirmed) {
            const ok = await dialog({
              title: one ? `Delete “${one.name}” permanently?` : `Delete ${plural(list.length, 'file')} permanently?`,
              body: one ? "It won't go to the Trash and can't be recovered." : "They won't go to the Trash and can't be recovered.",
              buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, kind: 'danger', default: true }],
            });
            if (!ok) return;
          }
          const res = one ? await helper({ op: 'delete', path: filePath(one) })
            : await helper({ op: 'delete', paths: list.map(filePath) });
          let gone = [];
          let errs = [];
          if (res.ok) {
            gone = one ? [one] : list.filter((e, i) => !res.results[i].error);
            errs = one ? [] : res.results.filter((r) => r.error);
          } else {
            if (!res.missing) throw new Error(errText(res));
            const dir = await getFolderAccess(list[0]);   // no helper: use Chrome's folder permission
            if (!dir) return;
            for (const e of list) {
              await dir.removeEntry(e.name);
              gone.push(e);
            }
          }
          removeEntries(gone);
          toast(one ? `Deleted ${one.name}` : `Deleted ${plural(gone.length, 'file')}`);
          if (errs.length) await failed(`Couldn't delete ${plural(errs.length, 'file')}`, errs.map(errLine));
        } catch (err) {
          await dialog({ title: "Couldn't delete", body: describeError(err), buttons: [{ label: 'OK', value: true, kind: 'primary' }] });
        }
      });
    }

    // ---------------- undo ----------------
    function undoLast() {
      return exclusive(async () => {
        const u = undoStack.pop();
        if (!u) return;
        try {
          if (u.kind === 'trash') {
            const single = u.items.length === 1;
            const res = single ? await helper({ op: 'restore', trashName: u.items[0].trashName })
              : await helper({ op: 'restore', trashNames: u.items.map((x) => x.trashName) });
            if (!res.ok) throw new Error(errText(res));
            const back = [];
            if (single) {
              addBack(u.items[0].entry, res.path);
              back.push(u.items[0].entry);
            } else {
              res.results.forEach((r, i) => {
                if (!r.path) return;
                addBack(u.items[i].entry, r.path);
                back.push(u.items[i].entry);
              });
            }
            showRestored(back);
            toast(back.length === 1 ? `Restored ${back[0].name}` : `Restored ${plural(back.length, 'file')}`);
          } else if (u.kind === 'move') {
            const res = await helper({ op: 'moveBack', pairs: u.items.map((x) => ({ from: x.from, to: x.to })) });
            if (!res.ok) throw new Error(errText(res));
            const back = [];
            res.results.forEach((r, i) => {
              if (!r.dest) return;
              addBack(u.items[i].entry, r.dest);
              back.push(u.items[i].entry);
            });
            showRestored(back);
            toast(back.length === 1 ? `Moved ${back[0].name} back` : `Moved ${plural(back.length, 'file')} back`);
          } else if (u.kind === 'rename') {
            const res = await helper({ op: 'rename', items: u.items.map((x) => ({ path: joinPath(folderPath, x.to), name: x.from })) });
            if (!res.ok) throw new Error(res.conflicts ? `“${res.conflicts[0]}” is taken now` : errText(res));
            applyRenames(u.items.map((x) => ({ e: x.entry, name: x.from })));
            toast(u.items.length === 1 ? `Renamed back to ${u.items[0].from}` : `Renamed ${plural(u.items.length, 'file')} back`);
          } else if (u.kind === 'rotate') {
            await rotateCore(u.entries, -u.turns, false);
          }
        } catch (err) {
          await dialog({
            title: "Couldn't undo",
            body: describeError(err) + (u.kind !== 'trash' ? ''
              : u.items.length === 1 ? '\nThe picture is still in the Trash, where your file manager can restore it.'
                : '\nThe files are still in the Trash, where your file manager can restore them.'),
            buttons: [{ label: 'OK', value: true, kind: 'primary' }],
          });
        }
      });
    }

    // ---------------- rename ----------------
    function nameProblem(name) {
      if (!name) return 'Type a name.';
      if (name.includes('/')) return 'A name can’t contain “/”.';
      if (name === '.' || name === '..') return `“${name}” isn’t a valid name.`;
      if (new TextEncoder().encode(name).length > 255) return 'That name is too long.';
      if (!kindOf(name)) return 'Keep a picture or video extension at the end, like .jpg.';
      return '';
    }

    function applyRenames(pairs) {
      const rekey = [];
      for (const { e, name } of pairs) {
        if (e.name === name) continue;
        const direct = e.thumbSrc === e.url;
        rekey.push({ from: e.name, to: name, size: e.size, mtime: e.mtime });
        e.name = name;
        e.url = new URL(encodeURIComponent(name), folderUrl).href;
        e.kind = kindOf(name);
        if (direct) e.thumbSrc = e.url;
      }
      if (rekey.length) reader({ op: 'rekey', renames: rekey });
      build();
      if (viewerOpen && images[cur]) {
        const e = images[cur];
        vname.textContent = e.name;
        document.title = `${e.name} — ${folderName}`;
        history.replaceState(history.state, '', viewHash(e.name));
        rememberLast(e);
      }
      scheduleInfo();
    }

    function renameFiles(list) {
      list = list.filter((e) => e && !e.isDir);
      if (!list.length) return undefined;
      return exclusive(() => (list.length === 1 ? renameOne(list[0]) : renameMany(list)));
    }

    async function renameOne(e) {
      const input = textField(e.name, 'New name');
      const box = mk('div');
      box.append(input, mk('div', 'merror'));
      const dot = e.name.lastIndexOf('.');
      let typeOk = '';
      let outcome = null;
      const ok = await dialog({
        title: `Rename “${e.name}”`,
        content: box,
        buttons: [{ label: 'Cancel', value: false }, { label: 'Rename', value: true, kind: 'primary' }],
        onOpen: () => {
          requestAnimationFrame(() => input.setSelectionRange(0, dot > 0 ? dot : e.name.length));
          return input;
        },
        validate: async () => {
          const name = input.value.trim();
          const problem = nameProblem(name);
          if (problem) return problem;
          if (name === e.name) {
            outcome = 'same';
            return '';
          }
          if (all.some((x) => x !== e && x.name === name)) return `“${name}” already exists in this folder.`;
          if (extOf(name) !== extOf(e.name) && typeOk !== name) {
            typeOk = name;
            return `That changes the file type from .${extOf(e.name)} to .${extOf(name)}. Press Rename again if you’re sure.`;
          }
          const res = await helper({ op: 'rename', items: [{ path: filePath(e), name }] });
          if (res.missing) {
            outcome = 'missing';
            return '';
          }
          if (!res.ok) return res.conflicts ? `“${name}” already exists in this folder.` : errText(res);
          outcome = { from: e.name, to: name };
          return '';
        },
      });
      if (!outcome || outcome === 'same') return;   // (a rename that happened counts even if Esc closed the dialog)
      if (outcome === 'missing') {
        if (ok) await needHelper('Renaming');
        return;
      }
      applyRenames([{ e, name: outcome.to }]);
      pushUndo({ kind: 'rename', items: [{ entry: e, from: outcome.from, to: outcome.to }] });
      toast(`Renamed to ${outcome.to}`, { label: 'Undo', run: undoLast });
    }

    function numberedNames(list, template, start) {
      const m = /#+/.exec(template);
      const width = m ? m[0].length : String(start + list.length - 1).length;
      return list.map((e, i) => {
        const n = String(start + i).padStart(width, '0');
        const base = m ? template.slice(0, m.index) + n + template.slice(m.index + m[0].length) : `${template.trim()} ${n}`;
        const dot = e.name.lastIndexOf('.');
        return base.trim() + (dot > 0 ? e.name.slice(dot) : '');
      });
    }

    async function renameMany(list) {
      const tpl = textField(`${folderName === '/' ? 'Picture' : folderName} ###`, 'Name pattern');
      const startAt = mk('input', 'mtext mnum');
      startAt.type = 'number';
      startAt.min = '0';
      startAt.value = '1';
      const preview = mk('div', 'mnames');
      const row = mk('label', 'mrow');
      row.append('Start at', startAt);
      const box = mk('div');
      box.append(mk('label', 'mlbl', 'New names (# marks the number):'), tpl, row, preview, mk('div', 'merror'));
      const names = () => numberedNames(list, tpl.value, Math.max(0, Math.floor(Number(startAt.value) || 0)));
      const update = () => {
        const n = names();
        preview.textContent = (n.length > 6 ? [...n.slice(0, 4), '…', n[n.length - 1]] : n).join('\n');
      };
      tpl.addEventListener('input', update);
      startAt.addEventListener('input', update);
      update();
      let outcome = null;
      const ok = await dialog({
        title: `Rename ${plural(list.length, 'file')}`,
        content: box,
        buttons: [{ label: 'Cancel', value: false }, { label: 'Rename', value: true, kind: 'primary' }],
        onOpen: () => {
          requestAnimationFrame(() => tpl.select());
          return tpl;
        },
        validate: async () => {
          const n = names();
          for (const name of n) {
            const problem = nameProblem(name);
            if (problem) return `${name}: ${problem}`;
          }
          if (new Set(n).size !== n.length) return 'Two files would get the same name. Add # for a number.';
          if (n.every((name, i) => name === list[i].name)) {
            outcome = 'same';
            return '';
          }
          const mine = new Set(list);
          const clash = n.find((name) => all.some((x) => !mine.has(x) && x.name === name));
          if (clash) return `“${clash}” already exists in this folder.`;
          const res = await helper({ op: 'rename', items: list.map((e, i) => ({ path: filePath(e), name: n[i] })) });
          if (res.missing) {
            outcome = 'missing';
            return '';
          }
          if (!res.ok) return res.conflicts ? `“${res.conflicts[0]}” already exists in this folder.` : errText(res);
          outcome = list.map((e, i) => ({ entry: e, from: e.name, to: n[i] }));
          return '';
        },
      });
      if (!outcome || outcome === 'same') return;
      if (outcome === 'missing') {
        if (ok) await needHelper('Renaming');
        return;
      }
      applyRenames(outcome.map((o) => ({ e: o.entry, name: o.to })));
      pushUndo({ kind: 'rename', items: outcome.filter((o) => o.from !== o.to) });
      toast(`Renamed ${plural(outcome.length, 'file')}`, { label: 'Undo', run: undoLast });
    }

    // ---------------- move and copy ----------------
    const RECENT_KEY = 'recentDests';
    async function recentDests() {
      if (!store) return [];
      try {
        return (await store.get(RECENT_KEY))[RECENT_KEY] || [];
      } catch (err) {
        return [];
      }
    }

    async function rememberDest(path) {
      if (!store) return;
      try {
        const list = (await recentDests()).filter((x) => x !== path);
        list.unshift(path);
        await store.set({ [RECENT_KEY]: list.slice(0, 8) });
      } catch (err) { /* extension reloaded */ }
    }

    async function chooseFolder(op, list) {
      const verb = op === 'move' ? 'Move' : 'Copy';
      const recent = (await recentDests()).filter((x) => x !== folderPath);
      const pathField = textField('', 'Folder path');
      pathField.dataset.ownEnter = '';
      const listEl = mk('div', 'dlist');
      listEl.tabIndex = -1;
      const err = mk('div', 'merror');
      const box = mk('div');
      box.append(mk('label', 'mlbl', 'Destination folder'), pathField);
      if (recent.length) {
        const chips = mk('div', 'chips');
        for (const r of recent) {
          const b = mk('button', '', baseName(r));
          b.type = 'button';
          b.title = r;
          b.dataset.ownEnter = '';
          b.addEventListener('click', () => go(r));
          chips.append(b);
        }
        box.append(chips);
      }
      box.append(listEl, err);
      let current = null;
      let mainBtn = null;
      const why = () => {
        if (!current) return 'Choose a folder.';
        if (current.dir === folderPath) return 'That’s the folder these files are in already.';
        if (!current.writable) return 'You can’t add files to this folder.';
        return '';
      };
      const refresh = () => {
        const w = why();
        if (mainBtn) mainBtn.disabled = !!w;
        err.textContent = current ? w : '';
      };
      const row = (icon, text, act) => {
        const b = mk('button');
        b.type = 'button';
        b.innerHTML = icon;
        b.append(text);
        b.addEventListener('click', act);
        return b;
      };
      const render = () => {
        pathField.value = current.dir;
        const rows = [];
        if (current.parent) rows.push(row(ICON.up1, 'Parent folder', () => go(current.parent)));
        for (const name of [...current.folders].sort((a, b) => collator.compare(a, b))) {
          rows.push(row(ICON.folder, name, () => go(joinPath(current.dir, name))));
        }
        if (!current.folders.length) rows.push(mk('div', 'dnote', 'No folders in here.'));
        const hadFocus = root.activeElement === listEl || listEl.contains(root.activeElement) || !root.activeElement;
        listEl.replaceChildren(...rows);
        listEl.scrollTop = 0;
        refresh();
        const first = listEl.querySelector('button');
        if (hadFocus && first) first.focus();
      };
      const go = async (path) => {
        const res = await helper({ op: 'listdir', dir: path, hidden: !!settings.showHidden });
        if (!res.ok) {
          err.textContent = `Can’t open ${path}: ${errText(res)}`;
          if (mainBtn && !current) mainBtn.disabled = true;
          return;
        }
        current = res;
        render();
      };
      const newFolder = () => {
        if (!current) return;
        const open = listEl.querySelector('input');
        if (open) {
          open.focus();
          return;
        }
        const field = textField('', 'New folder name');
        field.placeholder = 'New folder name, then Enter';
        field.dataset.ownEnter = '';
        field.addEventListener('keydown', async (ev) => {
          if (ev.key !== 'Enter') return;
          ev.preventDefault();
          const name = field.value.trim();
          if (!name || name.includes('/') || name === '.' || name === '..') {
            err.textContent = 'Type a folder name without “/”.';
            return;
          }
          const res = await helper({ op: 'mkdir', dir: current.dir, name });
          if (!res.ok) {
            err.textContent = `Couldn’t make that folder: ${errText(res)}`;
            return;
          }
          go(res.path);
        });
        listEl.prepend(field);
        field.focus();
      };
      pathField.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        go(pathField.value.trim() || '/');
      });
      const start = recent[0] || parentOf(folderPath);
      const ok = await dialog({
        title: `${verb} ${list.length === 1 ? `“${list[0].name}”` : plural(list.length, 'file')} to…`,
        content: box,
        wide: true,
        buttons: [
          { label: 'Cancel', value: false },
          { label: 'New folder…', value: 'new', left: true, run: newFolder },
          { label: `${verb} here`, value: true, kind: 'primary' },
        ],
        onOpen: () => {
          mainBtn = mbox.querySelector('.mbtns .primary');
          mainBtn.disabled = true;
          go(start).then(() => { if (!current) go(parentOf(folderPath)); });
          return listEl;
        },
        validate: () => why(),
      });
      return ok === true && current ? current.dir : null;
    }

    function transferFiles(list, op) {
      return exclusive(async () => {
        list = list.filter((e) => e && !e.isDir);
        if (!list.length) return;
        const ping = await helper({ op: 'ping' });
        if (!ping.ok) {
          if (ping.missing) await needHelper(op === 'move' ? 'Moving files' : 'Copying files');
          else await failed('The helper didn’t answer', [errText(ping)]);
          return;
        }
        const dest = await chooseFolder(op, list);
        if (!dest) return;
        const paths = list.map(filePath);
        const check = await helper({ op, paths, dest, onConflict: 'check' });
        if (!check.ok) {
          await failed(`Couldn’t ${op} ${list.length === 1 ? list[0].name : 'the files'}`, [errText(check)]);
          return;
        }
        let policy = 'rename';
        if (check.conflicts.length) {
          const n = check.conflicts.length;
          const choice = await dialog({
            title: n === 1 ? `“${check.conflicts[0]}” is already in “${baseName(dest)}”` : `${n} of these files are already in “${baseName(dest)}”`,
            body: n > 1 ? check.conflicts.slice(0, 6).join('\n') + (n > 6 ? `\n…and ${n - 6} more` : '') : '',
            buttons: [
              { label: 'Cancel', value: null },
              { label: 'Skip', value: 'skip' },
              { label: 'Keep both', value: 'rename', default: true },
              { label: 'Replace', value: 'replace', kind: 'danger' },
            ],
          });
          if (!choice) return;
          policy = choice;
        }
        const results = [];
        const BATCH = 20;
        for (let i = 0; i < paths.length; i += BATCH) {
          if (paths.length > BATCH) toast(`${op === 'move' ? 'Moving' : 'Copying'}… ${i} of ${paths.length}`);
          const part = paths.slice(i, i + BATCH);
          const res = await helper({ op, paths: part, dest, onConflict: policy });
          if (!res.ok) for (const p2 of part) results.push({ path: p2, error: errText(res) });
          else results.push(...res.results);
        }
        const byPath = new Map(list.map((e) => [filePath(e), e]));
        const done = results.filter((r) => r.dest);
        const errs = results.filter((r) => r.error);
        const skipped = results.filter((r) => r.skipped).length;
        if (done.length) await rememberDest(dest);
        if (op === 'move' && done.length) {
          const moved = done.map((r) => ({ entry: byPath.get(r.path), from: r.dest, to: r.path })).filter((m) => m.entry);
          removeEntries(moved.map((m) => m.entry));
          pushUndo({ kind: 'move', items: moved });
        }
        if (done.length) {
          let text = `${op === 'move' ? 'Moved' : 'Copied'} ${done.length === 1 ? baseName(done[0].path) : plural(done.length, 'file')} to ${baseName(dest)}`;
          if (skipped) text += ` · skipped ${skipped} already there`;
          toast(text, op === 'move' ? { label: 'Undo', run: undoLast } : undefined);
        } else if (skipped) {
          toast(`Skipped ${plural(skipped, 'file')} already in ${baseName(dest)}`);
        }
        if (errs.length) await failed(`Couldn’t ${op} ${plural(errs.length, 'file')}`, errs.map(errLine));
      });
    }

    // ---------------- lossless rotation ----------------
    function rotateFiles(list, turns) {
      return exclusive(() => rotateCore(list, turns, true));
    }

    async function rotateCore(list, turns, undoable) {
      list = list.filter((e) => e && !e.isDir);
      const jpegs = list.filter((e) => JPEG_EXT.has(extOf(e.name)));
      if (!jpegs.length) {
        if (list.length) toast('Lossless rotation works for JPEG photos. Press C in the viewer to rotate and save other pictures.');
        return;
      }
      const res = await helper({ op: 'rotate', paths: jpegs.map(filePath), turns });
      if (!res.ok) {
        if (res.missing) await needHelper('Rotating photos');
        else await failed('Couldn’t rotate', [errText(res)]);
        return;
      }
      const ok = [];
      const errs = [];
      res.results.forEach((r, i) => {
        const e = jpegs[i];
        if (r.error) {
          errs.push(`${e.name}: ${errText(r)}`);
          return;
        }
        forgetThumb(e);
        e.size = r.size;
        e.mtime = r.mtime;
        e.sizeText = formatSize(r.size);
        e.dateText = new Date(r.mtime * 1000).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'medium' });
        e.url = new URL(encodeURIComponent(e.name), folderUrl).href + '?v=' + Date.now();
        ok.push(e);
      });
      if (ok.length) {
        const shownE = viewerOpen ? images[cur] : null;
        build();
        if (viewerOpen && shownE && ok.includes(shownE)) show(images.indexOf(shownE), false);
        if (undoable) pushUndo({ kind: 'rotate', entries: ok, turns });
        const skipped = list.length - jpegs.length;
        const what = ok.length === 1 ? ok[0].name : plural(ok.length, 'photo');
        const skipText = skipped === 1 ? ' · skipped 1 file that isn’t a JPEG' : skipped ? ` · skipped ${skipped} files that aren’t JPEGs` : '';
        toast(`${undoable ? 'Rotated' : 'Rotated back'} ${what}${skipText}`,
          undoable ? { label: 'Undo', run: undoLast } : undefined);
      }
      if (errs.length) await failed(`Couldn’t rotate ${plural(errs.length, 'photo')}`, errs);
    }

    // ---------------- paths and the file manager ----------------
    async function copyPaths(list) {
      if (!list.length) return;
      if (await copyText(list.map(filePath).join('\n'))) toast(list.length === 1 ? 'Copied the path' : `Copied ${list.length} paths`);
      else toast('Couldn’t copy to the clipboard');
    }

    async function revealFile(e) {
      if (!e) return;
      const res = await helper({ op: 'reveal', path: filePath(e) });
      if (res.ok) toast('Opened the folder in your file manager');
      else if (res.missing) await needHelper('Showing files in the file manager');
      else toast(`Couldn’t open the file manager: ${errText(res)}`);
    }

    // ---------------- actions menu ----------------
    function selectAll() {
      picked.clear();
      for (const e of images) picked.add(e);
      renderPicks();
    }

    function menuItems() {
      const list = targets();
      const n = list.length;
      const jpeg = list.some((e) => JPEG_EXT.has(extOf(e.name)));
      const out = [
        { label: n > 1 ? `Rename ${n} files…` : 'Rename…', key: 'F2', act: () => renameFiles(list), on: n > 0 },
        { label: 'Copy to…', key: 'F7', act: () => transferFiles(list, 'copy'), on: n > 0 },
        { label: 'Move to…', key: 'F8', act: () => transferFiles(list, 'move'), on: n > 0 },
        '-',
        { label: 'Rotate right', key: ']', act: () => rotateFiles(list, 1), on: jpeg },
        { label: 'Rotate left', key: '[', act: () => rotateFiles(list, -1), on: jpeg },
        '-',
        { label: n > 1 ? 'Copy paths' : 'Copy path', key: 'Ctrl+C', act: () => copyPaths(list), on: n > 0 },
        { label: 'Show in file manager', act: () => revealFile(list[0]), on: n === 1 },
        '-',
        { label: 'Move to the Trash', key: 'Delete', act: () => deleteFiles(list, false), on: n > 0 },
        { label: 'Delete permanently…', key: 'Shift+Delete', act: () => deleteFiles(list, true), on: n > 0, danger: true },
      ];
      if (!viewerOpen) out.push('-', { label: 'Select all', key: 'Ctrl+A', act: selectAll, on: images.length > 0 });
      return { list, items: out };
    }

    function openMenu(x, y) {
      togglePopover(false);
      const { list, items: entries } = menuItems();
      const head = list.length > 1 ? `${list.length} selected` : list.length ? list[0].name : 'Nothing selected';
      const nodes = [mk('div', 'mhead', head)];
      for (const it of entries) {
        if (it === '-') {
          nodes.push(mk('hr'));
          continue;
        }
        const b = mk('button', it.danger ? 'danger' : '');
        b.type = 'button';
        b.setAttribute('role', 'menuitem');
        b.append(it.label);
        if (it.key) b.append(mk('kbd', '', it.key));
        b.disabled = !it.on;
        b.addEventListener('click', (ev) => {
          if (!ev.isTrusted) return;
          closeMenu();
          it.act();
        });
        nodes.push(b);
      }
      menuEl.replaceChildren(...nodes);
      menuEl.hidden = false;
      const r = app.getBoundingClientRect();
      const w = menuEl.offsetWidth;
      const h = menuEl.offsetHeight;
      menuEl.style.left = Math.max(4, Math.min(x - r.left, r.width - w - 4)) + 'px';
      menuEl.style.top = Math.max(4, Math.min(y - r.top, r.height - h - 4)) + 'px';
      const first = menuEl.querySelector('button:not(:disabled)');
      if (first) first.focus();
    }

    function closeMenu() {
      if (menuEl.hidden) return;
      menuEl.hidden = true;
      menuEl.replaceChildren();
      if (!modal || modal.hidden) (viewerOpen ? stage : grid).focus({ preventScroll: true });
    }

    function openMenuAtButton(btn) {
      const r = btn.getBoundingClientRect();
      openMenu(r.right - 250, r.bottom + 6);
    }

    function menuKey(ev) {
      const buttons = [...menuEl.querySelectorAll('button:not(:disabled)')];
      const i = buttons.indexOf(ev.composedPath()[0]);
      switch (ev.key) {
        case 'Escape': closeMenu(); return true;
        case 'ArrowDown': (buttons[i + 1] || buttons[0]).focus(); return true;
        case 'ArrowUp': (buttons[i - 1] || buttons[buttons.length - 1]).focus(); return true;
        case 'Home': buttons[0].focus(); return true;
        case 'End': buttons[buttons.length - 1].focus(); return true;
        case 'Enter': case ' ': return false;     // the focused button clicks itself
        case 'Tab': return true;
        default: return true;
      }
    }

    // ---------------- info panel ----------------
    let infoTimer = null;
    let infoToken = 0;

    function setInfoPanel(on) {
      settings.infoPanel = on;
      saveSettings({ infoPanel: on });
      infoPanel.hidden = !on;
      for (const b of root.querySelectorAll('.infobtn')) b.classList.toggle('on', on);
      if (on) renderInfo();
    }

    function scheduleInfo() {
      if (infoPanel.hidden) return;
      clearTimeout(infoTimer);
      infoTimer = setTimeout(renderInfo, 60);
    }

    const trimNum = (v, d = 1) => String(Number(Number(v).toFixed(d)));
    const fmtExposure = (t) => (t >= 1 ? `${trimNum(t)} s` : `1/${Math.round(1 / t)} s`);

    function fmtTaken(t) {
      const opts = { dateStyle: 'medium', timeStyle: 'short' };
      if (t.wall) {
        const m = /^(\d+)-(\d+)-(\d+)T(\d+):(\d+):(\d+)/.exec(t.wall);
        if (m) {
          const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
          return d.toLocaleString(undefined, opts) + (t.zone && t.zone !== 'Z' ? ` (UTC${t.zone})` : '');
        }
      }
      return new Date(t.ms).toLocaleString(undefined, opts);
    }

    function cameraName(make, model) {
      if (!model) return make || '';
      if (!make) return model;
      const brand = make.split(/\s+/)[0].toLowerCase();
      return model.toLowerCase().startsWith(brand) ? model : `${make} ${model}`;
    }

    function infoRows(e, m) {
      const rows = [];
      if (m.taken) rows.push(['Taken', fmtTaken(m.taken)]);
      const cam = cameraName(m.make, m.model);
      if (cam) rows.push(['Camera', cam]);
      if (m.lens) rows.push(['Lens', m.lens]);
      const ex = [m.exposure > 0 ? fmtExposure(m.exposure) : '', m.fnumber > 0 ? `f/${trimNum(m.fnumber)}` : '',
        m.iso > 0 ? `ISO ${Math.round(m.iso)}` : ''].filter(Boolean).join(' · ');
      if (ex) rows.push(['Exposure', ex]);
      if (m.focal > 0) {
        const equiv = m.focal35 > 0 && Math.round(m.focal35) !== Math.round(m.focal) ? ` (${Math.round(m.focal35)} mm equiv.)` : '';
        rows.push(['Focal length', `${trimNum(m.focal)} mm${equiv}`]);
      }
      if (m.bias) rows.push(['Exposure bias', `${m.bias > 0 ? '+' : '−'}${trimNum(Math.abs(m.bias))} EV`]);
      if (m.flash !== undefined) rows.push(['Flash', m.flash & 1 ? 'Fired' : 'Off']);
      const w = m.w || (viewerOpen && shownIdx === cur && images[cur] === e ? nat.w : 0);
      const h = m.h || (viewerOpen && shownIdx === cur && images[cur] === e ? nat.h : 0);
      if (w && h) rows.push(['Size', `${w} × ${h}` + (w * h >= 1e6 ? ` (${(w * h / 1e6).toFixed(1)} MP)` : '')]);
      const dur = m.duration || e.duration;
      if (dur > 0) rows.push(['Length', fmtDuration(dur)]);
      rows.push(['File', [e.sizeText, extOf(e.name).toUpperCase()].filter(Boolean).join(' · ')]);
      if (e.dateText) rows.push(['Modified', e.dateText]);
      if (m.gps) {
        const g = m.gps;
        const place = mk('span');
        place.append(`${g.lat.toFixed(5)}, ${g.lon.toFixed(5)}${Number.isFinite(g.alt) ? ` · ${Math.round(g.alt)} m` : ''} `);
        const a = mk('a', '', 'Map');
        a.href = `https://www.openstreetmap.org/?mlat=${g.lat}&mlon=${g.lon}#map=15/${g.lat}/${g.lon}`;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.title = 'Open this place in OpenStreetMap';
        place.append(a);
        rows.push(['Location', place]);
      }
      if (m.software) rows.push(['Software', m.software]);
      if (m.artist) rows.push(['Artist', m.artist]);
      if (m.copyright) rows.push(['Copyright', m.copyright]);
      if (m.description) rows.push(['Description', m.description]);
      return rows;
    }

    function infoList(rows) {
      const dl = mk('dl');
      for (const [k, v] of rows) {
        const dd = mk('dd');
        if (typeof v === 'string') dd.textContent = v;
        else dd.append(v);
        dl.append(mk('dt', '', k), dd);
      }
      return dl;
    }

    async function renderInfo() {
      if (infoPanel.hidden) return;
      const token = ++infoToken;
      const e = viewerOpen ? images[cur] : items[sel];
      if (!e) {
        infoPanel.replaceChildren(mk('div', 'inote', 'Select a picture to see its details.'));
        return;
      }
      const head = [mk('h4', '', e.name), mk('div', 'ipath', folderPath)];
      if (e.isDir) {
        infoPanel.replaceChildren(...head, infoList([['Kind', 'Folder']]));
        return;
      }
      const extra = !viewerOpen && picked.size > 1 ? [mk('div', 'inote', `${picked.size} files selected`)] : [];
      infoPanel.replaceChildren(...head, infoList(infoRows(e, e.meta || {})), ...(e.meta ? [] : [mk('div', 'inote', 'Reading…')]), ...extra);
      if (e.meta) return;
      const res = await reader({ op: 'info', file: fileRef(e) });
      if (token !== infoToken) return;
      e.meta = res.info || {};
      if (res.info && res.info.taken && e.taken === undefined) e.taken = res.info.taken.ms;
      const note = res.info ? [] : [mk('div', 'inote', 'Couldn’t read the details of this file.')];
      infoPanel.replaceChildren(...head, infoList(infoRows(e, e.meta)), ...note, ...extra);
    }

    // ---------------- keyboard ----------------
    function onKey(ev) {
      if (app.hidden || ev.defaultPrevented || !ev.isTrusted) return;
      const target = ev.composedPath()[0];
      const tag = target && target.tagName;
      const typing = tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
      const stop = () => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      if (!modal.hidden) {
        if (modalKey(ev)) stop();
        return;
      }
      if (!menuEl.hidden) {
        if (menuKey(ev)) stop();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
        const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
        if (typing && k !== 'f') return;          // fields keep their own copy, paste and undo
        if (k === 'z' && !ev.shiftKey) {
          if (!editing && undoStack.length) {
            stop();
            undoLast();
          }
          return;
        }
        if (editing || ev.shiftKey) return;
        if (k === 'f' && !viewerOpen) {
          stop();
          focusFilter();
        } else if (k === 'a' && !viewerOpen) {
          stop();
          selectAll();
        } else if (k === 'c') {
          const textSel = String((window.getSelection && window.getSelection()) || '');
          const list = targets();
          if (list.length && !textSel) {
            stop();
            copyPaths(list);
          }
        } else if (k === ' ' && !viewerOpen) {
          const e = items[sel];
          if (e && !e.isDir) {
            stop();
            togglePick(e);
            anchor = sel;
          }
        }
        return;
      }
      const fkey = ev.key === 'F2' || ev.key === 'F7' || ev.key === 'F8';   // no meaning in a text field
      if (typing && ev.key !== 'Escape' && !fkey) {
        if (target === filterInput && (ev.key === 'ArrowDown' || ev.key === 'Enter')) {
          stop();
          grid.focus({ preventScroll: true });
          if (sel < 0 && items.length) select(0);
        }
        return;
      }
      const handled = editing ? editKey(ev) || ev.key === 'F7' : viewerOpen ? viewerKey(ev) : gridKey(ev);
      if (handled) stop();             // (F7 would otherwise ask about Chrome's caret browsing)
    }

    function focusFilter() {
      if (viewerOpen) return;
      filterInput.focus();
      filterInput.select();
    }

    function openMenuAtTile() {
      const t = grid.children[sel];
      if (t) {
        const r = t.getBoundingClientRect();
        openMenu(r.left + 12, r.bottom - 8);
      } else {
        openMenuAtButton(q('.bar .menubtn'));
      }
    }

    function openMenuAtStage() {
      const r = stage.getBoundingClientRect();
      openMenu(r.left + r.width / 2 - 125, r.top + r.height / 3);
    }

    function gridKey(ev) {
      const k = ev.key;
      if (k === 'Escape') {
        if (!popover.hidden) {
          togglePopover(false);
          return true;
        }
        if (filterText || ev.composedPath()[0] === filterInput) {
          filterInput.value = '';
          if (filterText) setFilter('');
          grid.focus({ preventScroll: true });
          return true;
        }
        return clearPicks();
      }
      if (k === 'Backspace' || (ev.altKey && k === 'ArrowUp')) { goUp(); return true; }
      if (ev.altKey) return false;
      if (k === 'F2') { renameFiles(targets()); return true; }
      if (k === 'F7') { transferFiles(targets(), 'copy'); return true; }
      if (k === 'F8') { transferFiles(targets(), 'move'); return true; }
      if (k === ']' || k === '[') { rotateFiles(targets(), k === ']' ? 1 : -1); return true; }
      if (k === 'i' || k === 'I') { setInfoPanel(infoPanel.hidden); return true; }
      if (k === '/') { focusFilter(); return true; }
      if (k === 'ContextMenu' || (k === 'F10' && ev.shiftKey)) { openMenuAtTile(); return true; }
      if (k === '+' || k === '=') { setThumbSize(settings.thumbSize + 20); return true; }
      if (k === '-' || k === '_') { setThumbSize(settings.thumbSize - 20); return true; }
      const n = items.length;
      if (!n) return false;
      const cols = columns();
      const moveTo = (i) => {
        i = Math.max(0, Math.min(n - 1, i));
        if (ev.shiftKey) {
          if (anchor < 0) anchor = sel < 0 ? i : sel;
          select(i);
          pickRange(anchor, i, false);
        } else {
          select(i);
          anchor = i;
          clearPicks();
        }
      };
      switch (k) {
        case 'ArrowRight': moveTo(sel + 1); return true;
        case 'ArrowLeft': moveTo(sel - 1); return true;
        case 'ArrowDown': moveTo(sel < 0 ? 0 : sel + cols); return true;
        case 'ArrowUp': moveTo(sel - cols); return true;
        case 'Home': moveTo(0); return true;
        case 'End': moveTo(n - 1); return true;
        case 'Delete': {
          const list = targets();
          if (!list.length) return false;
          deleteFiles(list, ev.shiftKey);
          return true;
        }
        case 'Enter':
        case ' ': activate(sel < 0 ? 0 : sel); return true;
        default: return false;
      }
    }

    function viewerKey(ev) {
      if (ev.altKey) return false;
      const pannable = stage.classList.contains('can-pan');
      const P = 120;
      poke();
      switch (ev.key) {
        case 'Escape':
          if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
          else if (performance.now() - fsExitedAt > 400) closeViewer();
          return true;
        case ' ': case 'PageDown': step(1); return true;
        case 'Backspace': case 'PageUp': step(-1); return true;
        case 'ArrowRight': if (pannable) pan(-P, 0); else step(1); return true;
        case 'ArrowLeft': if (pannable) pan(P, 0); else step(-1); return true;
        case 'ArrowDown': if (pannable) pan(0, -P); return pannable;
        case 'ArrowUp': if (pannable) pan(0, P); return pannable;
        case 'Home': show(0); return true;
        case 'End': show(images.length - 1); return true;
        case '+': case '=': zoomStep(1); return true;
        case '-': case '_': zoomStep(-1); return true;
        case '1': zoomTo(1); return true;
        case '2': zoomTo(2); return true;
        case '3': zoomTo(3); return true;
        case 'x': case 'X': case '0': setFit(); return true;
        case 'r': rotate(90); return true;
        case 'R': rotate(-90); return true;
        case 'f': case 'F': toggleFullscreen(); return true;
        case 's': case 'S': toggleSlideshow(); return true;
        case 't': case 'T': toggleStrip(); return true;
        case 'c': case 'C': case 'e': case 'E': enterEdit(); return true;
        case 'i': case 'I': setInfoPanel(infoPanel.hidden); return true;
        case ']': rotateFiles(targets(), 1); return true;
        case '[': rotateFiles(targets(), -1); return true;
        case 'F2': renameFiles(targets()); return true;
        case 'F7': transferFiles(targets(), 'copy'); return true;
        case 'F8': transferFiles(targets(), 'move'); return true;
        case 'Enter': return playPause();
        case 'ContextMenu': openMenuAtStage(); return true;
        case 'Delete': deleteFiles(targets(), ev.shiftKey); return true;
        default: return false;
      }
    }

    function editKey(ev) {
      if (busy) return true;
      if (ev.altKey) return false;
      const n = ev.shiftKey ? 10 : 1;
      switch (ev.key) {
        case 'Escape': cancelEdit(); return true;
        case 'Enter': saveEdit('copy'); return true;
        case 'r': editRotate(1); return true;
        case 'R': editRotate(-1); return true;
        case 'h': case 'H': editFlip('x'); return true;
        case 'v': case 'V': editFlip('y'); return true;
        case 'ArrowLeft': nudge(-n, 0); return true;
        case 'ArrowRight': nudge(n, 0); return true;
        case 'ArrowUp': nudge(0, -n); return true;
        case 'ArrowDown': nudge(0, n); return true;
        default: return false;
      }
    }

    function modalKey(ev) {
      if (ev.key === 'Escape') { closeModal(modalCancel); return true; }
      const t = ev.composedPath()[0];
      const inside = !!t && modal.contains(t);
      const field = inside && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');
      if (ev.key === 'Enter') {
        if (inside && (t.tagName === 'BUTTON' || (t.dataset && 'ownEnter' in t.dataset))) return false;   // let it act
        pressButton(modal.querySelector('.mbtns [data-default]'));
        return true;
      }
      if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && inside) {
        const list = modal.querySelector('.dlist');
        if (list && (list.contains(t) || t.classList.contains('mtext'))) {
          const bs = [...list.querySelectorAll('button')];
          const i = bs.indexOf(t);
          const next = i < 0 ? (ev.key === 'ArrowDown' ? bs[0] : null) : bs[i + (ev.key === 'ArrowDown' ? 1 : -1)];
          if (next) next.focus();
          return true;
        }
      }
      if (ev.key === 'Tab' || field) return false;
      if (ev.key === ' ' && inside && t.tagName === 'BUTTON') return false;   // the focused button acts
      return true;                                 // swallow everything else while a dialog is open
    }

    // ---------------- events ----------------
    const actions = {
      up: goUp,
      sortdir: () => {
        settings.sortDir = -settings.sortDir;
        saveSettings({ sortDir: settings.sortDir });
        renderSortDir();
        build();
      },
      options: () => togglePopover(),
      plain: () => setPlain(true),
      thumbs: () => setPlain(false),
      close: () => closeViewer(),
      prev: () => step(-1),
      next: () => step(1),
      zoomin: () => zoomStep(1),
      zoomout: () => zoomStep(-1),
      zoomtoggle: () => toggleZoom(),
      fit: setFit,
      actual: () => zoomTo(1),
      rotl: () => rotate(-90),
      rotr: () => rotate(90),
      slideshow: toggleSlideshow,
      strip: toggleStrip,
      fullscreen: toggleFullscreen,
      original: openOriginal,
      trash: (ev) => deleteFiles([images[cur]], !!(ev && ev.shiftKey)),
      edit: enterEdit,
      editcancel: cancelEdit,
      aspectswap: swapAspect,
      erotl: () => editRotate(-1),
      erotr: () => editRotate(1),
      flipx: () => editFlip('x'),
      flipy: () => editFlip('y'),
      editreset: resetEdit,
      overwrite: () => saveEdit('overwrite'),
      savecopy: () => saveEdit('copy'),
      info: () => setInfoPanel(infoPanel.hidden),
      menu: (ev) => {
        if (!menuEl.hidden) closeMenu();
        else openMenuAtButton(ev.target.closest('[data-act]'));
      },
      clearcache: () => clearCache(),
    };

    root.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-act]');
      if (!b || b.disabled || !ev.isTrusted) return;
      const fn = actions[b.dataset.act];
      if (!fn) return;
      ev.preventDefault();
      fn(ev);
      if (b.dataset.act === 'options' || b.dataset.act === 'menu' || b.dataset.act === 'clearcache') return;
      if (viewerOpen) stage.focus({ preventScroll: true });
      else if (!app.hidden) grid.focus({ preventScroll: true });
    });

    root.addEventListener('pointerdown', (ev) => {
      const path = ev.composedPath();
      if (!menuEl.hidden && !path.includes(menuEl) && !path.some((n) => n.classList && n.classList.contains('menubtn'))) closeMenu();
      if (popover.hidden) return;
      if (path.includes(popover) || path.includes(optionsBtn)) return;
      togglePopover(false);
    }, true);

    grid.addEventListener('click', (ev) => {
      const t = ev.target.closest('.tile');
      if (!t || ev.button !== 0 || ev.altKey) return;
      const i = Number(t.dataset.i);
      const e = items[i];
      if (!e) return;
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey) {
        if (e.isDir && !ev.shiftKey) return;       // Ctrl+click on a folder: Chrome opens a new tab
        ev.preventDefault();
        if (ev.shiftKey) {
          pickRange(anchor >= 0 ? anchor : sel >= 0 ? sel : i, i, ev.ctrlKey || ev.metaKey);
        } else {
          togglePick(e);
          anchor = i;
        }
        select(i, false);
        return;
      }
      select(i, false);
      anchor = i;
      clearPicks();
      if (e.isDir) return;                         // the link opens the folder
      ev.preventDefault();
      openViewer(e.idx, true);
    });

    grid.addEventListener('contextmenu', (ev) => {
      const t = ev.target.closest('.tile');
      const e = t && items[Number(t.dataset.i)];
      if (!e || e.isDir) return;                   // folders keep Chrome's own menu
      ev.preventDefault();
      const i = Number(t.dataset.i);
      if (!picked.has(e)) {
        clearPicks();
        anchor = i;
      }
      select(i, false);
      openMenu(ev.clientX, ev.clientY);
    });
    stage.addEventListener('contextmenu', (ev) => {
      if (editing) return;
      ev.preventDefault();
      openMenu(ev.clientX, ev.clientY);
    });
    grid.addEventListener('scroll', () => closeMenu(), { passive: true });

    let filterTimer = null;
    filterInput.addEventListener('input', () => {
      clearTimeout(filterTimer);
      filterTimer = setTimeout(() => setFilter(filterInput.value), 80);
    });

    async function refreshCacheSize() {
      cacheSizeEl.textContent = 'Thumbnail cache: …';
      const r = await reader({ op: 'stats' });
      cacheSizeEl.textContent = r && typeof r.thumbs === 'number'
        ? `Thumbnail cache: ${formatSize(r.bytes)} (${plural(r.thumbs, 'picture')})` : 'Thumbnail cache';
    }

    async function clearCache() {
      const r = await reader({ op: 'clear' });
      toast(r && r.ok ? 'Cleared the thumbnail cache' : `Couldn’t clear the cache: ${(r && r.error) || 'no answer'}`);
      refreshCacheSize();
    }

    sortSel.addEventListener('change', () => {
      settings.sortKey = sortSel.value;
      saveSettings({ sortKey: settings.sortKey });
      build();
      if (settings.sortKey === 'taken') sortByDatesWhenReady();
      grid.focus({ preventScroll: true });
    });
    sizeRange.addEventListener('input', () => setThumbSize(Number(sizeRange.value), false));
    sizeRange.addEventListener('change', () => {
      setThumbSize(Number(sizeRange.value));
      grid.focus({ preventScroll: true });
    });

    popover.addEventListener('change', (ev) => {
      const el = ev.target.closest('[data-opt]');
      if (!el) return;
      const k = el.dataset.opt;
      settings[k] = el.type === 'checkbox' ? el.checked : Number(el.value);
      saveSettings({ [k]: settings[k] });
      if (k === 'showHidden') build();
    });

    track.addEventListener('click', (ev) => {
      const b = ev.target.closest('.sthumb');
      if (!b) return;
      show(Number(b.dataset.i));
      stage.focus({ preventScroll: true });
    });

    strip.addEventListener('wheel', (ev) => {
      if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;   // native horizontal scrolling
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
      strip.scrollLeft += ev.deltaY * unit;
      ev.preventDefault();
    }, { passive: false });

    stage.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      if (editing) return;
      poke();
      const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
      if (ev.ctrlKey || ev.metaKey) {                          // Ctrl+wheel / pinch: zoom
        const p = stagePoint(ev);
        zoomTo(scale * Math.exp(-ev.deltaY * unit * 0.002), p.x, p.y);
        return;
      }
      if (stage.classList.contains('can-pan')) {               // zoomed in: scroll the image
        pan(-ev.deltaX * unit, -ev.deltaY * unit);
        return;
      }
      const now = performance.now();                           // otherwise: flip images
      if (now - lastWheel > 250) wheelAcc = 0;
      lastWheel = now;
      wheelAcc += (Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX) * unit;
      if (Math.abs(wheelAcc) >= 40 && now - lastFlip > 180) {
        step(wheelAcc > 0 ? 1 : -1);
        wheelAcc = 0;
        lastFlip = now;
      }
    }, { passive: false });

    stage.addEventListener('pointerdown', (ev) => {
      poke();
      if (editing || ev.button !== 0 || ev.target.closest('.nav')) return;
      if (!stage.classList.contains('can-pan')) return;
      drag = { x: ev.clientX, y: ev.clientY, tx, ty, id: ev.pointerId };
      stage.setPointerCapture(ev.pointerId);
      stage.classList.add('panning');
      ev.preventDefault();
    });
    stage.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      tx = drag.tx + (ev.clientX - drag.x);
      ty = drag.ty + (ev.clientY - drag.y);
      fitMode = false;
      clampPan();
      apply();
    });
    const endDrag = () => {
      if (!drag) return;
      try { stage.releasePointerCapture(drag.id); } catch (e) { /* already released */ }
      drag = null;
      stage.classList.remove('panning');
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
    stage.addEventListener('dblclick', (ev) => {
      if (editing || ev.target.closest('.nav')) return;
      const p = stagePoint(ev);
      toggleZoom(p.x, p.y);
    });

    // crop box: drag inside to move, pull a handle to resize, drag outside to draw a new box
    cropEl.addEventListener('pointerdown', (ev) => {
      if (!editing || busy || ev.button !== 0) return;
      const p = toImg(ev);
      const handle = ev.target.dataset ? ev.target.dataset.h : undefined;
      const c0 = { ...edit.crop };
      if (handle) {
        cdrag = { mode: handle.length === 2 ? 'corner' : 'edge', handle, c0 };
      } else if (ev.target === cbox) {
        cdrag = { mode: 'move', p0: p, c0 };
      } else {
        const d = dims();
        cdrag = { mode: 'new', a: { x: clamp(p.x, 0, d.w), y: clamp(p.y, 0, d.h) }, c0 };
      }
      cropEl.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    cropEl.addEventListener('pointermove', (ev) => {
      if (!cdrag) return;
      const p = toImg(ev);
      if (cdrag.mode === 'move') moveCrop(cdrag.c0, p.x - cdrag.p0.x, p.y - cdrag.p0.y);
      else if (cdrag.mode === 'new') dragFrom(cdrag.a, p);
      else if (cdrag.mode === 'corner') resizeCorner(cdrag.c0, cdrag.handle, p);
      else resizeEdge(cdrag.c0, cdrag.handle, p);
      fixCrop();
      renderCrop();
    });
    const endCrop = () => {
      if (!cdrag) return;
      if (cdrag.mode === 'new' && (edit.crop.w < 4 || edit.crop.h < 4)) edit.crop = cdrag.c0;   // a click
      cdrag = null;
      renderCrop();
    };
    cropEl.addEventListener('pointerup', endCrop);
    cropEl.addEventListener('pointercancel', endCrop);
    aspectSel.addEventListener('change', () => {
      applyAspect();
      stage.focus({ preventScroll: true });
    });
    resizeSel.addEventListener('change', () => {
      updateEditInfo();
      stage.focus({ preventScroll: true });
    });

    viewer.addEventListener('pointermove', poke);
    addEventListener('keydown', onKey, true);
    addEventListener('popstate', () => {
      const want = hashParams().view;
      const i = want == null ? -1 : images.findIndex((e) => e.name === want);
      if (i >= 0) {
        if (viewerOpen) show(i);
        else {
          pushedHistory = false;
          openViewer(i, false);
        }
      } else if (viewerOpen) {
        pushedHistory = false;
        closeViewer(true);
      }
    });
    document.addEventListener('fullscreenchange', () => {
      const fs = !!document.fullscreenElement;
      if (!fs) fsExitedAt = performance.now();
      viewer.classList.toggle('fs', fs);
      btnFs.classList.toggle('on', fs);
      poke();
    });
    new ResizeObserver(() => { if (viewerOpen) layout(); }).observe(stage);

    // ---------------- start ----------------
    renderCrumbs();
    q('[data-act="up"]').disabled = segs.length === 0;
    sortSel.value = settings.sortKey;
    if (sortSel.value !== settings.sortKey) sortSel.value = settings.sortKey = 'name';
    renderSortDir();
    setThumbSize(settings.thumbSize, false);
    infoPanel.hidden = !settings.infoPanel;
    for (const b of root.querySelectorAll('.infobtn')) b.classList.toggle('on', !!settings.infoPanel);
    build();
    if (settings.sortKey === 'taken') sortByDatesWhenReady();

    const want = hashParams().view;
    if (want != null) {
      let i = images.findIndex((e) => e.name === want);
      if (i < 0 && want.startsWith('.') && all.some((e) => !e.isDir && e.name === want)) {
        settings.showHidden = true;                 // for this visit only; not saved
        build();
        i = images.findIndex((e) => e.name === want);
      }
      if (i >= 0) openViewer(i, false);
      else history.replaceState(null, '', location.pathname);
    }
    if (!viewerOpen) {
      grid.focus({ preventScroll: true });
      lastSeen().then((name) => {                   // back where you left off in this folder
        if (viewerOpen || sel >= 0 || !name) return;
        const i = items.findIndex((e) => e.name === name);
        if (i < 0) return;
        select(i, false);
        anchor = i;
        grid.children[i].scrollIntoView({ block: 'center' });
      });
    }
    if (!infoPanel.hidden) renderInfo();
  }
})();
