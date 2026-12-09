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
  const IMAGE_EXT = new Set([
    'jpg', 'jpeg', 'jpe', 'jfif', 'pjpeg', 'pjp', 'png', 'apng', 'gif',
    'webp', 'avif', 'bmp', 'ico', 'cur', 'svg', 'jxl',
  ]);
  const extOf = (name) => {
    const i = name.lastIndexOf('.');
    return i > 0 ? name.slice(i + 1).toLowerCase() : '';
  };
  const isImage = (name) => IMAGE_EXT.has(extOf(name));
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
  };

  // ---------------------------------------------------------------------- CSS
  const CSS = `
:host { all: initial; }
[hidden] { display: none !important; }
* { box-sizing: border-box; }
.app {
  position: fixed; inset: 0; z-index: 2147483646;
  display: flex; flex-direction: column;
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
.thumb { width: var(--ts); height: var(--ts); display: flex; align-items: center; justify-content: center;
  border-radius: 5px; background: var(--tile); overflow: hidden; }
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
@media (max-width: 1180px) { .field .lbl { display: none; } }
@media (max-width: 960px) { .ebar .vtitle { display: none; } }
@media (max-width: 860px) {
  .count, input.tsize { display: none; }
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
  <section class="browser">
    <header class="bar">
      <button data-act="up" title="Parent folder (Backspace)">${ICON.up}</button>
      <nav class="crumbs" aria-label="Folder path"></nav>
      <span class="grow"></span>
      <span class="count"></span>
      <select class="sort" title="Sort images by">
        <option value="name">Name</option>
        <option value="mtime">Date modified</option>
        <option value="size">Size</option>
        <option value="type">Type</option>
      </select>
      <button data-act="sortdir" class="sortdir"></button>
      <input class="tsize" type="range" min="80" max="320" step="10" title="Thumbnail size (+ / −)">
      <button data-act="options" title="Options and keyboard shortcuts">${ICON.options}</button>
      <button data-act="plain" title="Show Chrome's plain file list">${ICON.list}</button>
    </header>
    <main class="grid" tabindex="0"></main>
    <div class="empty" hidden>No images or folders here.</div>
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
    <div class="keys">
      <span class="kh">Folder</span>
      <kbd>Arrows</kbd><span>Select</span>
      <kbd>Enter</kbd><span>Open image or folder</span>
      <kbd>Backspace</kbd><span>Parent folder</span>
      <kbd>+ −</kbd><span>Thumbnail size</span>
      <span class="kh">Viewer</span>
      <kbd>Space / Backspace</kbd><span>Next / previous</span>
      <kbd>→ ←</kbd><span>Next / previous (pans when zoomed in)</span>
      <kbd>Wheel</kbd><span>Next / previous (pans when zoomed in)</span>
      <kbd>Ctrl+Wheel</kbd><span>Zoom at the pointer</span>
      <kbd>+ − 1 2 3 X</kbd><span>Zoom in, out, 100%, 200%, 300%, fit</span>
      <kbd>R / Shift+R</kbd><span>Rotate right / left (view only)</span>
      <kbd>S · F · T</kbd><span>Slideshow · fullscreen · filmstrip</span>
      <kbd>Home / End</kbd><span>First / last image</span>
      <kbd>Esc</kbd><span>Back to the folder</span>
      <span class="kh">Deleting (viewer or folder)</span>
      <kbd>Delete</kbd><span>Move to the Trash</span>
      <kbd>Shift+Delete</kbd><span>Delete permanently (asks first)</span>
      <kbd>Ctrl+Z</kbd><span>Undo the last move to the Trash</span>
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
    <div class="mbox" role="dialog" aria-modal="true"><h3></h3><p></p><div class="mbtns"></div></div>
  </div>
  <div class="toast" hidden></div>
</div>
<button class="backbtn" data-act="thumbs" hidden>${ICON.grid}<span>Thumbnails</span></button>`;

  // -------------------------------------------------------------------- entry
  const contentType = document.contentType || '';
  if (contentType.startsWith('image/')) {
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
    const btnOverwrite = q('[data-act="overwrite"]');
    const cropEl = q('.crop');
    const cbox = q('.cbox');
    const modal = q('.modal');
    const toastEl = q('.toast');
    let photo = q('.photo');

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
    const preloads = [];
    const dpr = () => window.devicePixelRatio || 1;
    const folderUrl = location.href.split('#')[0];
    const segsDecoded = segs.map(safeDecode);
    const folderPath = '/' + segsDecoded.join('/');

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
      const visible = all.filter((e) => settings.showHidden || !e.name.startsWith('.'));
      const folders = visible.filter((e) => e.isDir).sort((a, b) => collator.compare(a.name, b.name));
      const key = settings.sortKey;
      const dir = settings.sortDir;
      images = visible.filter((e) => !e.isDir && isImage(e.name)).sort((a, b) => {
        let r = 0;
        if (key === 'mtime') r = a.mtime - b.mtime;
        else if (key === 'size') r = a.size - b.size;
        else if (key === 'type') r = collator.compare(extOf(a.name), extOf(b.name));
        return (r || collator.compare(a.name, b.name)) * dir;
      });
      images.forEach((e, i) => { e.idx = i; });
      const others = visible.filter((e) => !e.isDir && !isImage(e.name)).length;
      const keep = items[sel];
      items = folders.concat(images);
      const parts = [plural(images.length, 'image')];
      if (folders.length) parts.push(plural(folders.length, 'folder'));
      if (others) parts.push(plural(others, 'other file'));
      countEl.textContent = parts.join(' · ');
      renderGrid();
      sel = -1;
      if (keep && items.includes(keep)) select(items.indexOf(keep));
      stripBuilt = false;
    }

    function renderGrid() {
      const frag = document.createDocumentFragment();
      items.forEach((e, i) => {
        const t = document.createElement('a');
        t.className = 'tile ' + (e.isDir ? 'folder' : 'image');
        t.dataset.i = String(i);
        t.href = e.isDir ? e.url : e.url + '#raw';   // middle-click opens the plain file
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
          im.addEventListener('error', () => t.classList.add('broken'), { once: true });
          im.src = e.url;
          box.append(im);
        }
        const cap = document.createElement('div');
        cap.className = 'cap';
        cap.textContent = e.name;
        t.append(box, cap);
        frag.append(t);
      });
      grid.replaceChildren(frag);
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
      const frag = document.createDocumentFragment();
      images.forEach((e, i) => {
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
        im.addEventListener('error', () => b.classList.add('broken'), { once: true });
        im.src = e.url;
        b.append(im);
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
      viewerOpen = false;
      viewer.hidden = true;
      browser.hidden = false;
      document.title = folderName;
      const e = images[cur];
      if (e) select(items.indexOf(e));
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
      document.title = `${e.name} — ${folderName}`;
      const h = viewHash(e.name);
      if (location.hash !== h) history.replaceState(history.state, '', h);
      markStrip(smooth);

      const token = ++loadToken;
      const im = new Image();
      im.className = 'photo';
      im.alt = e.name;
      im.draggable = false;
      im.decoding = 'async';
      im.src = e.url;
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
          vmeta.textContent = [w && hh ? `${w} × ${hh}` : '', e.sizeText, e.dateText].filter(Boolean).join('  ·  ');
        } else {
          shownIdx = -1;
          photo.hidden = true;
          msg.textContent = `Chrome can't display “${e.name}”.`;
          msg.hidden = false;
        }
        preload(idx);
      };
      im.decode().then(() => finish(true), () => finish(im.naturalWidth > 0));
    }

    function preload(idx) {
      preloads.length = 0;
      for (const j of [idx + 1, idx - 1, idx + 2]) {
        const e = images[j];
        if (!e) continue;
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
      if (!fitMode) setFit();
      else zoomTo(scale < 0.999 ? 1 : 2, cx, cy);
    }

    function rotate(deg) {
      rot = (rot + (fx * fy > 0 ? deg : -deg) + 360) % 360;   // always turns the way it looks on screen
      layout();
    }

    function stagePoint(ev) {
      const r = stage.getBoundingClientRect();
      return { x: ev.clientX - r.left - r.width / 2, y: ev.clientY - r.top - r.height / 2 };
    }

    function pan(dx, dy) {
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
      if (slideTimer) startSlideshow();
    }

    function startSlideshow() {
      stopSlideshow();
      slideTimer = setInterval(() => show(cur + 1 < images.length ? cur + 1 : 0), settings.slideshowSec * 1000);
      btnShow.classList.add('on');
      btnShow.innerHTML = ICON.pause;
      btnShow.title = 'Stop slideshow (S)';
    }

    function stopSlideshow() {
      if (slideTimer) clearInterval(slideTimer);
      slideTimer = null;
      btnShow.classList.remove('on');
      btnShow.innerHTML = ICON.play;
      btnShow.title = 'Slideshow (S)';
    }

    function toggleSlideshow() {
      if (slideTimer) stopSlideshow();
      else startSlideshow();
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
    const JPEG_EXT = new Set(['jpg', 'jpeg', 'jpe', 'jfif', 'pjpeg', 'pjp']);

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
    function dialog({ title, body, buttons }) {
      return new Promise((resolve) => {
        if (modalResolve) modalResolve(modalCancel);
        modalResolve = resolve;
        modalCancel = buttons[0].value;
        modal.querySelector('h3').textContent = title;
        modal.querySelector('p').textContent = body;
        const row = modal.querySelector('.mbtns');
        // Enter picks the default button: one marked `default`, else the primary one, else
        // the first (Cancel). A destructive button is only the default when marked so.
        const def = buttons.find((b) => b.default) || buttons.find((b) => b.kind === 'primary') || buttons[0];
        row.replaceChildren(...buttons.map((b) => {
          const el = document.createElement('button');
          el.textContent = b.label;
          if (b.kind) el.className = b.kind;
          if (b === def) el.dataset.default = '';
          el.addEventListener('click', () => closeModal(b.value));
          return el;
        }));
        modal.hidden = false;
        row.querySelector('[data-default]').focus();
      });
    }

    function closeModal(value) {
      modal.hidden = true;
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

    // ---------------- deleting ----------------
    // Delete moves the picture to the desktop Trash through the small helper program
    // (trash-helper.py), because Chrome blocks extensions from the Trash folder.
    // Without the helper, the picture can still be deleted permanently, after asking.
    let deleting = false;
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

    async function deleteImage(e, permanent) {
      if (!e || e.isDir || deleting || busy || editing) return;
      deleting = true;
      try {
        let confirmed = false;
        if (!permanent) {
          const res = await helper({ op: 'trash', path: filePath(e) });
          if (res.ok) {
            afterRemoval(e);
            undoStack.push({ entry: e, trashName: res.trashName });
            if (undoStack.length > 50) undoStack.shift();
            toast(`Moved ${e.name} to the Trash`, { label: 'Undo', run: undoDelete });
            return;
          }
          if (!res.missing) throw new Error(res.error);
          const choice = await dialog({
            title: 'Moving to the Trash needs a small helper',
            body: "Chrome doesn't let extensions use your Trash folder by themselves. To make Delete move " +
              'pictures to the Trash, where your file manager can restore them, open a terminal in the ' +
              "extension's folder and run this once:\n\n" + setupCommand() + '\n\n' +
              'Or delete this picture permanently instead.',
            buttons: [
              { label: 'Cancel', value: 'cancel' },
              { label: 'Copy command', value: 'copy', default: true },
              { label: 'Delete permanently', value: 'delete', kind: 'danger' },
            ],
          });
          if (choice === 'copy') {
            try {
              await navigator.clipboard.writeText(setupCommand());
              toast('Command copied. Run it in the extension folder, then press Delete again.');
            } catch (err) {
              toast(setupCommand());
            }
            return;
          }
          if (choice !== 'delete') return;
          confirmed = true;
        }
        if (!confirmed) {
          const ok = await dialog({
            title: `Delete “${e.name}” permanently?`,
            body: "It won't go to the Trash and can't be recovered.",
            buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, kind: 'danger', default: true }],
          });
          if (!ok) return;
        }
        const res = await helper({ op: 'delete', path: filePath(e) });
        if (!res.ok) {
          if (!res.missing) throw new Error(res.error);
          const dir = await getFolderAccess(e);           // no helper: use Chrome's folder permission
          if (!dir) return;
          await dir.removeEntry(e.name);
        }
        afterRemoval(e);
        toast(`Deleted ${e.name}`);
      } catch (err) {
        await dialog({ title: "Couldn't delete", body: describeError(err), buttons: [{ label: 'OK', value: true, kind: 'primary' }] });
      } finally {
        deleting = false;
      }
    }

    function afterRemoval(e) {
      const vIdx = images.indexOf(e);
      const gIdx = items.indexOf(e);
      const i = all.indexOf(e);
      if (i >= 0) all.splice(i, 1);
      build();
      if (viewerOpen) {
        if (!images.length) {
          closeViewer();
          return;
        }
        buildStrip();
        show(Math.min(Math.max(vIdx, 0), images.length - 1), false);
      } else if (items.length) {
        select(Math.min(Math.max(gIdx, 0), items.length - 1));
      }
    }

    async function undoDelete() {
      if (deleting || busy || editing || !undoStack.length) return;
      const u = undoStack.pop();
      deleting = true;
      try {
        const res = await helper({ op: 'restore', trashName: u.trashName });
        if (!res.ok) throw new Error(res.error);
        const e = u.entry;
        e.name = res.path.slice(res.path.lastIndexOf('/') + 1);   // "name (2).jpg" if the name was taken meanwhile
        e.url = new URL(encodeURIComponent(e.name), folderUrl).href + '?v=' + Date.now();
        all.push(e);
        build();
        if (!images.includes(e)) {
          settings.showHidden = true;                  // a hidden file: show hidden files for this visit
          build();
        }
        if (viewerOpen) {
          buildStrip();
          show(images.indexOf(e), false);
        } else {
          select(items.indexOf(e));
        }
        toast(`Restored ${e.name}`);
      } catch (err) {
        await dialog({
          title: "Couldn't undo",
          body: describeError(err) + '\nThe picture is still in the Trash, where your file manager can restore it.',
          buttons: [{ label: 'OK', value: true, kind: 'primary' }],
        });
      } finally {
        deleting = false;
      }
    }

    // ---------------- keyboard ----------------
    function onKey(ev) {
      if (app.hidden || ev.defaultPrevented || !ev.isTrusted) return;
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && (ev.key === 'z' || ev.key === 'Z')) {
        if (modal.hidden && !editing && undoStack.length) {
          ev.preventDefault();
          ev.stopPropagation();
          undoDelete();
        }
        return;
      }
      if (ev.ctrlKey || ev.metaKey) return;
      const target = ev.composedPath()[0];
      const tag = target && target.tagName;
      if (!modal.hidden) {
        if (modalKey(ev)) { ev.preventDefault(); ev.stopPropagation(); }
        return;
      }
      if ((tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') && ev.key !== 'Escape') return;
      const handled = editing ? editKey(ev) : viewerOpen ? viewerKey(ev) : gridKey(ev);
      if (handled) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    }

    function gridKey(ev) {
      const k = ev.key;
      if (k === 'Escape') {
        if (popover.hidden) return false;
        togglePopover(false);
        return true;
      }
      if (k === 'Backspace' || (ev.altKey && k === 'ArrowUp')) { goUp(); return true; }
      if (ev.altKey) return false;
      if (k === '+' || k === '=') { setThumbSize(settings.thumbSize + 20); return true; }
      if (k === '-' || k === '_') { setThumbSize(settings.thumbSize - 20); return true; }
      const n = items.length;
      if (!n) return false;
      const cols = columns();
      switch (k) {
        case 'ArrowRight': select(Math.min(n - 1, sel + 1)); return true;
        case 'ArrowLeft': select(Math.max(0, sel - 1)); return true;
        case 'ArrowDown': select(sel < 0 ? 0 : Math.min(n - 1, sel + cols)); return true;
        case 'ArrowUp': select(Math.max(0, sel - cols)); return true;
        case 'Home': select(0); return true;
        case 'End': select(n - 1); return true;
        case 'Delete': {
          const e = items[sel];
          if (!e || e.isDir) return false;
          deleteImage(e, ev.shiftKey);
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
        case 'Delete': deleteImage(images[cur], ev.shiftKey); return true;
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
      if (ev.key === 'Tab') return false;
      if (ev.key === 'Enter' || ev.key === ' ') {
        const t = ev.composedPath()[0];
        if (t && t.tagName === 'BUTTON' && modal.contains(t)) return false;   // let the focused button act
        const main = modal.querySelector('.mbtns [data-default]');
        if (main && ev.key === 'Enter') main.click();
        return true;
      }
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
      trash: (ev) => deleteImage(images[cur], !!(ev && ev.shiftKey)),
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
    };

    root.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-act]');
      if (!b || b.disabled || !ev.isTrusted) return;
      const fn = actions[b.dataset.act];
      if (!fn) return;
      ev.preventDefault();
      fn(ev);
      if (b.dataset.act === 'options') return;
      if (viewerOpen) stage.focus({ preventScroll: true });
      else if (!app.hidden) grid.focus({ preventScroll: true });
    });

    root.addEventListener('pointerdown', (ev) => {
      if (popover.hidden) return;
      const path = ev.composedPath();
      if (path.includes(popover) || path.includes(optionsBtn)) return;
      togglePopover(false);
    }, true);

    grid.addEventListener('click', (ev) => {
      const t = ev.target.closest('.tile');
      if (!t || ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey) return;
      const i = Number(t.dataset.i);
      const e = items[i];
      if (!e) return;
      select(i, false);
      if (e.isDir) return;                         // the link opens the folder
      ev.preventDefault();
      openViewer(e.idx, true);
    });

    sortSel.addEventListener('change', () => {
      settings.sortKey = sortSel.value;
      saveSettings({ sortKey: settings.sortKey });
      build();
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
      if (slideTimer) startSlideshow();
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
    renderSortDir();
    setThumbSize(settings.thumbSize, false);
    build();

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
    if (!viewerOpen) grid.focus({ preventScroll: true });
  }
})();
