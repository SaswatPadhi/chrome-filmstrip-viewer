/*
 * Filmstrip Viewer: background reader (an offscreen document).
 *
 * A folder page on file:// can show pictures but can't read their bytes. This page
 * can, so the folder pages ask it (through the service worker) for anything that
 * needs a file's contents: photo metadata, thumbnails of big pictures (cached in
 * IndexedDB so folders open fast the next time), thumbnails your file manager already
 * made, and pictures Chrome can't show on its own: RAW previews, HEIC photos and
 * video frames. It only reads files; it never changes them.
 */
'use strict';

const OFFSCREEN = new URLSearchParams(location.search).get('role') === 'offscreen';
const THUMB = 384;                     // longest side of cached thumbnails
const THUMB_TYPE = 'image/webp';
const THUMB_QUALITY = 0.8;
const CACHE_MIN_BYTES = 256 * 1024;    // smaller pictures load fast enough as they are
const NATIVE_CACHED = new Set(['jpg', 'jpeg', 'jpe', 'jfif', 'pjpeg', 'pjp', 'png', 'webp', 'avif', 'jxl', 'bmp']);
const LIMITS = { thumbs: [8000, 7000], meta: [40000, 36000] };
const DAY = 86400000;

// ---------------------------------------------------------------- files
const fileUrl = (folder, name) => folder + encodeURIComponent(name);
const extOf = (name) => FsvMeta.extOf(name);

function folderPath(folder) {
  try {
    return decodeURIComponent(new URL(folder).pathname).replace(/\/$/, '') || '/';
  } catch (e) {
    return '';
  }
}

async function readRange(url, off, len) {
  const res = await fetch(url, { headers: { Range: `bytes=${off}-${off + len - 1}` } });
  if (!res.ok) throw new Error(`couldn't read the file (${res.status})`);
  const buf = new Uint8Array(await res.arrayBuffer());
  return buf.length > len ? buf.subarray(off, off + len) : buf;   // range ignored: cut it ourselves
}

async function readAll(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`couldn't read the file (${res.status})`);
  return res.blob();
}

// ------------------------------------------------------------ work lanes
let seq = 0;
function lane(n) {
  const q = [];
  let active = 0;
  const pump = () => {
    while (active < n && q.length) {
      let best = 0;
      for (let i = 1; i < q.length; i++) {
        if (q[i].p < q[best].p || (q[i].p === q[best].p && q[i].s < q[best].s)) best = i;
      }
      const t = q.splice(best, 1)[0];
      active++;
      Promise.resolve().then(t.fn).then(t.res, t.rej).finally(() => {
        active--;
        pump();
      });
    }
  };
  const run = (p, fn) => new Promise((res, rej) => {
    q.push({ p, fn, res, rej, s: ++seq });
    pump();
  });
  run.pending = () => q.length + active;
  return run;
}
const io = lane(4);                    // metadata: small reads
const heavy = lane(1);                 // decoding and scaling pictures

// ------------------------------------------------------------- IndexedDB
let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const r = indexedDB.open('fsv-cache', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('thumbs', { keyPath: 'key' }).createIndex('used', 'used');
        d.createObjectStore('meta', { keyPath: 'key' }).createIndex('used', 'used');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = tx.onabort = () => reject(tx.error);
});

async function getMany(store, keys) {
  const d = await db();
  const tx = d.transaction(store);
  const os = tx.objectStore(store);
  const out = new Array(keys.length);
  keys.forEach((k, i) => {
    const r = os.get(k);
    r.onsuccess = () => { out[i] = r.result; };
  });
  await done(tx);
  return out;
}

async function put(store, value) {
  const d = await db();
  const tx = d.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  await done(tx);
  scheduleTrim();
}

async function touch(store, values) {
  if (!values.length) return;
  const d = await db();
  const tx = d.transaction(store, 'readwrite');
  const now = Date.now();
  for (const v of values) tx.objectStore(store).put({ ...v, used: now });
  await done(tx);
}

let trimTimer = null;
function scheduleTrim() {
  if (trimTimer) return;
  trimTimer = setTimeout(() => {
    trimTimer = null;
    trim().catch(() => {});
  }, 20000);
}

async function trim(limits = LIMITS) {
  const d = await db();
  for (const store of ['thumbs', 'meta']) {
    const [max, keep] = limits[store];
    const tx = d.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    const count = await new Promise((res) => { const r = os.count(); r.onsuccess = () => res(r.result); });
    if (count > max) {
      let extra = count - keep;
      const cur = os.index('used').openCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c || extra <= 0) return;
        c.delete();
        extra--;
        c.continue();
      };
    }
    await done(tx);
  }
}

const cacheKey = (folder, f) => `${fileUrl(folder, f.name)}|${f.size}|${f.mtime}`;

// ------------------------------------------------------------- metadata
const infoInFlight = new Map();

async function getInfo(folder, f, prio = 2) {
  const key = cacheKey(folder, f);
  if (infoInFlight.has(key)) return infoInFlight.get(key);
  const p = (async () => {
    const [hit] = await getMany('meta', [key]).catch(() => [null]);
    if (hit) {
      if (Date.now() - hit.used > DAY) touch('meta', [hit]).catch(() => {});
      return hit.info;
    }
    const info = await io(prio, async () => {
      const url = fileUrl(folder, f.name);
      const src = new FsvMeta.Source((o, l) => readRange(url, o, l), f.size);
      return FsvMeta.info(src, f.name);
    });
    if (!info.error) await put('meta', { key, info, used: Date.now() }).catch(() => {});
    return info;
  })();
  infoInFlight.set(key, p);
  try {
    return await p;
  } finally {
    infoInFlight.delete(key);
  }
}

function publicInfo(info) {
  const out = { ...info };
  delete out.preview;
  delete out.previews;
  delete out.raw;
  if (info.preview) out.hasPreview = true;
  return out;
}

// -------------------------------------------- thumbnails from the file manager
// freedesktop.org thumbnail spec: ~/.cache/thumbnails/<size>/<md5 of the file URI>.png
const GLIB_SAFE = new Set("!$&'()*+,-./0123456789:=@ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz~");
function glibUri(path) {
  let s = 'file://';
  for (const b of new TextEncoder().encode(path)) {
    const c = String.fromCharCode(b);
    s += b < 128 && GLIB_SAFE.has(c) ? c : '%' + b.toString(16).toUpperCase().padStart(2, '0');
  }
  return s;
}

function md5hex(bytes) {
  const K = new Int32Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const n = bytes.length;
  const blocks = ((n + 8) >>> 6) + 1;
  const w = new Int32Array(blocks * 16);
  for (let i = 0; i < n; i++) w[i >> 2] |= bytes[i] << ((i % 4) * 8);
  w[n >> 2] |= 0x80 << ((n % 4) * 8);
  w[blocks * 16 - 2] = (n * 8) | 0;
  w[blocks * 16 - 1] = Math.floor(n / 0x20000000);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89 | 0;
  let c0 = 0x98badcfe | 0;
  let d0 = 0x10325476;
  for (let blk = 0; blk < w.length; blk += 16) {
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i++) {
      let F;
      let g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + w[blk + g]) | 0;
      A = D;
      D = C;
      C = B;
      const s = S[(i >> 4) * 4 + (i % 4)];
      B = (B + ((F << s) | (F >>> (32 - s)))) | 0;
    }
    a0 = (a0 + A) | 0;
    b0 = (b0 + B) | 0;
    c0 = (c0 + C) | 0;
    d0 = (d0 + D) | 0;
  }
  let hex = '';
  for (const v of [a0, b0, c0, d0]) for (let k = 0; k < 4; k++) hex += ((v >>> (8 * k)) & 255).toString(16).padStart(2, '0');
  return hex;
}

const latin1 = new TextDecoder('latin1');
function pngMeta(buf) {
  if (buf.length < 33 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4E || buf[3] !== 0x47) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out = { w: dv.getUint32(16), h: dv.getUint32(20), text: {} };
  let p = 8;
  for (let k = 0; k < 256 && p + 8 <= buf.length; k++) {
    const len = dv.getUint32(p);
    const type = latin1.decode(buf.subarray(p + 4, p + 8));
    if (type === 'tEXt' || type === 'iTXt') {
      const d = buf.subarray(p + 8, Math.min(buf.length, p + 8 + len));
      const z = d.indexOf(0);
      if (z > 0) {
        const key = latin1.decode(d.subarray(0, z));
        let rest = d.subarray(z + 1);
        if (type === 'iTXt') {
          if (rest[0] !== 0) { p += 12 + len; continue; }           // compressed: not used for these keys
          rest = rest.subarray(2);
          const l1 = rest.indexOf(0);
          rest = rest.subarray(l1 + 1);
          const l2 = rest.indexOf(0);
          rest = rest.subarray(l2 + 1);
          out.text[key] = new TextDecoder().decode(rest);
        } else {
          out.text[key] = latin1.decode(rest);
        }
      }
    }
    if (type === 'IEND') break;
    p += 12 + len;
  }
  return out;
}

function guessCacheHome(path) {
  let m = /^\/home\/([^/]+)\//.exec(path + '/');
  if (m) return `/home/${m[1]}/.cache`;
  m = /^\/run\/media\/([^/]+)\//.exec(path + '/');
  if (m) return `/home/${m[1]}/.cache`;
  if (/^\/root\//.test(path + '/')) return '/root/.cache';
  return '';
}

const encodePath = (p) => 'file://' + p.split('/').map(encodeURIComponent).join('/');

async function xdgThumb(folder, f, env) {
  const dir = folderPath(folder);
  const home = (env && env.cacheHome) || guessCacheHome(dir);
  if (!home || !f.mtime) return null;
  const uri = glibUri((dir === '/' ? '' : dir) + '/' + f.name);
  const sum = md5hex(new TextEncoder().encode(uri));
  for (const size of ['x-large', 'large']) {
    let buf;
    try {
      const res = await fetch(encodePath(`${home}/thumbnails/${size}/${sum}.png`));
      if (!res.ok) continue;
      buf = new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      continue;
    }
    const meta = pngMeta(buf);
    if (!meta) continue;
    if (meta.text['Thumb::URI'] && meta.text['Thumb::URI'] !== uri) continue;
    if (String(meta.text['Thumb::MTime'] || '').split('.')[0] !== String(Math.floor(f.mtime))) continue;
    return { blob: new Blob([buf], { type: 'image/png' }), w: meta.w, h: meta.h };
  }
  return null;
}

// ------------------------------------------------------------- pictures
async function decodeBlob(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch (err) {
    const u = URL.createObjectURL(blob);         // SVG and friends: through <img>
    try {
      const im = new Image();
      im.src = u;
      await im.decode();
      return await createImageBitmap(im);
    } finally {
      URL.revokeObjectURL(u);
    }
  }
}

async function scaled(source, max) {
  const sw = source.width || source.videoWidth;
  const sh = source.height || source.videoHeight;
  if (!sw || !sh) throw new Error('the picture is empty');
  const s = Math.min(1, max / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * s));
  const h = Math.max(1, Math.round(sh * s));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, w, h);
  return { blob: await canvas.convertToBlob({ type: THUMB_TYPE, quality: THUMB_QUALITY }), w, h };
}

let heicWorker = null;
let heicId = 0;
const heicWaiting = new Map();
function heic(blob, max, type, quality) {
  if (!heicWorker) {
    heicWorker = new Worker('heic-worker.js');
    heicWorker.onmessage = (ev) => {
      const w = heicWaiting.get(ev.data.id);
      if (!w) return;
      heicWaiting.delete(ev.data.id);
      if (ev.data.ok) w.resolve(ev.data);
      else w.reject(new Error(ev.data.error));
    };
    heicWorker.onerror = () => {
      for (const w of heicWaiting.values()) w.reject(new Error('the HEIC decoder stopped'));
      heicWaiting.clear();
      heicWorker = null;
    };
  }
  return blob.arrayBuffer().then((buf) => new Promise((resolve, reject) => {
    const id = ++heicId;
    heicWaiting.set(id, { resolve, reject });
    heicWorker.postMessage({ id, bytes: buf, max, type, quality }, [buf]);
  }));
}

async function rawJpeg(folder, f) {
  const info = await getInfo(folder, f, 1);
  const p = info.preview;
  if (!p) throw new Error('this RAW file has no preview picture Chrome can show');
  const bytes = await readRange(fileUrl(folder, f.name), p.off, p.len);
  return { blob: new Blob([FsvMeta.withOrientation(bytes, p.orientation)], { type: 'image/jpeg' }), p };
}

function videoFrame(url) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    let finished = false;
    const finish = (fn, arg) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
      fn(arg);
    };
    const timer = setTimeout(() => finish(reject, new Error('the video took too long to open')), 20000);
    v.onerror = () => finish(reject, new Error("Chrome can't play this video"));
    v.onloadedmetadata = () => {
      const d = Number.isFinite(v.duration) ? v.duration : 0;
      v.currentTime = Math.min(1, d * 0.1);
    };
    v.onseeked = async () => {
      try {
        const out = await scaled(v, THUMB);
        out.duration = Number.isFinite(v.duration) ? v.duration : undefined;
        finish(resolve, out);
      } catch (err) {
        finish(reject, err);
      }
    };
    v.src = url;
  });
}

async function makeThumb(folder, f) {
  const url = fileUrl(folder, f.name);
  if (f.kind === 'video') return videoFrame(url);
  if (f.kind === 'heic') {
    const r = await heic(await readAll(url), THUMB, THUMB_TYPE, THUMB_QUALITY);
    return { blob: r.blob, w: r.w, h: r.h };
  }
  const blob = f.kind === 'raw' ? (await rawJpeg(folder, f)).blob : await readAll(url);
  const bmp = await decodeBlob(blob);
  try {
    return await scaled(bmp, THUMB);
  } finally {
    if (bmp.close) bmp.close();
  }
}

const wantsCache = (f) => f.kind !== 'image' || (NATIVE_CACHED.has(extOf(f.name)) && f.size >= CACHE_MIN_BYTES);

async function b64(blob) {
  const u = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}

const pack = async (blob, w, h, from) => ({ b64: await b64(blob), mime: blob.type || 'image/png', w, h, from });

// ---------------------------------------------------------------- requests
async function thumbs(m) {
  const files = m.files || [];
  const keys = files.map((f) => cacheKey(m.folder, f));
  const hits = await getMany('thumbs', keys).catch(() => []);
  const out = {};
  const stale = [];
  await Promise.all(files.map(async (f, i) => {
    const hit = hits[i];
    if (hit) {
      if (Date.now() - hit.used > DAY) stale.push(hit);
      if (m.reply !== false) out[f.name] = await pack(hit.data, hit.w, hit.h, 'cache');
      else out[f.name] = { from: 'cache' };
      return;
    }
    if (m.xdg !== false) {
      const x = await xdgThumb(m.folder, f, m.env);
      if (x) {
        out[f.name] = m.reply !== false ? await pack(x.blob, x.w, x.h, 'xdg') : { from: 'xdg' };
        return;
      }
    }
    if (!m.make || !wantsCache(f)) return;
    try {
      const made = await heavy(m.priority == null ? 3 : m.priority, () => makeThumb(m.folder, f));
      await put('thumbs', { key: keys[i], data: made.blob, w: made.w, h: made.h, bytes: made.blob.size, used: Date.now() })
        .catch(() => {});
      out[f.name] = m.reply !== false ? await pack(made.blob, made.w, made.h, 'made') : { from: 'made' };
      if (made.duration) out[f.name].duration = made.duration;
    } catch (err) {
      out[f.name] = { error: String((err && err.message) || err) };
    }
  }));
  touch('thumbs', stale).catch(() => {});
  return { thumbs: out };
}

async function dates(m) {
  const out = {};
  await Promise.all((m.files || []).map(async (f) => {
    try {
      const info = await getInfo(m.folder, f, 3);
      out[f.name] = { taken: info.taken ? info.taken.ms : null, w: info.w || 0, h: info.h || 0 };
    } catch (err) {
      out[f.name] = { taken: null, error: String((err && err.message) || err) };
    }
  }));
  return { dates: out };
}

const fullCache = [];
async function full(m) {
  const f = m.file;
  const key = cacheKey(m.folder, f);
  const hit = fullCache.find((x) => x.key === key);
  if (hit) return hit.value;
  let r;
  if (f.kind === 'raw') {
    const { blob, p } = await heavy(0, () => rawJpeg(m.folder, f));
    r = { blob, w: p.orientation >= 5 ? p.h : p.w, h: p.orientation >= 5 ? p.w : p.h };
  } else if (f.kind === 'heic') {
    const blob = await readAll(fileUrl(m.folder, f.name));
    r = await heavy(0, () => heic(blob, 0, 'image/jpeg', 0.92));
  } else {
    throw new Error('Chrome shows this file by itself');
  }
  const value = await pack(r.blob, r.w, r.h, 'full');
  fullCache.unshift({ key, value });
  fullCache.length = Math.min(fullCache.length, 4);
  return value;
}

async function rekey(m) {
  const d = await db();
  for (const store of ['thumbs', 'meta']) {
    const tx = d.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    for (const r of m.renames || []) {
      const from = cacheKey(m.folder, { name: r.from, size: r.size, mtime: r.mtime });
      const to = cacheKey(m.folder, { name: r.to, size: r.size, mtime: r.mtime });
      const g = os.get(from);
      g.onsuccess = () => {
        if (!g.result) return;
        os.delete(from);
        os.put({ ...g.result, key: to });
      };
    }
    await done(tx);
  }
  return { ok: true };
}

async function stats() {
  const d = await db();
  const tx = d.transaction(['thumbs', 'meta']);
  let bytes = 0;
  let thumbsCount = 0;
  const cur = tx.objectStore('thumbs').openCursor();
  cur.onsuccess = () => {
    const c = cur.result;
    if (!c) return;
    bytes += c.value.bytes || 0;
    thumbsCount++;
    c.continue();
  };
  let metaCount = 0;
  const cnt = tx.objectStore('meta').count();
  cnt.onsuccess = () => { metaCount = cnt.result; };
  await done(tx);
  return { thumbs: thumbsCount, meta: metaCount, bytes };
}

async function clear() {
  const d = await db();
  const tx = d.transaction(['thumbs', 'meta'], 'readwrite');
  tx.objectStore('thumbs').clear();
  tx.objectStore('meta').clear();
  await done(tx);
  fullCache.length = 0;
  return { ok: true };
}

async function handle(m) {
  switch (m.op) {
    case 'thumbs': return thumbs(m);
    case 'dates': return dates(m);
    case 'info': return { info: publicInfo(await getInfo(m.folder, m.file, 1)) };
    case 'full': return full(m);
    case 'rekey': return rekey(m);
    case 'stats': return stats();
    case 'clear': return clear();
    case 'trim': await trim(m.limits || LIMITS); return { ok: true };
    case 'ping': return { ok: true, pending: heavy.pending() + io.pending() };
    default: throw new Error(`unknown request ${m.op}`);
  }
}

if (OFFSCREEN) {
  chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
    // only the service worker talks to the reader (it checks who is asking)
    if (!m || m.type !== 'fsv-reader' || sender.tab || sender.id !== chrome.runtime.id) return undefined;
    handle(m).then(sendResponse, (err) => sendResponse({ error: String((err && err.message) || err) }));
    return true;
  });
}
