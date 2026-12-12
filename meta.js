/*
 * Filmstrip Viewer: metadata readers.
 *
 * Used by the background reader page (reader.js). Everything works on a random-access
 * byte source, so only the parts of a file that matter are read: the Exif block of a
 * photo, the directories of a RAW file and its embedded JPEG preview, the header boxes
 * of a HEIC or video file. Nothing here touches the DOM, so it also runs in tests.
 */
var FsvMeta = (() => {
  'use strict';

  // ------------------------------------------------------------- file kinds
  const IMAGE_EXT = new Set([
    'jpg', 'jpeg', 'jpe', 'jfif', 'pjpeg', 'pjp', 'png', 'apng', 'gif',
    'webp', 'avif', 'bmp', 'ico', 'cur', 'svg', 'jxl',
  ]);
  const RAW_EXT = new Set([
    'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng', 'raf', 'orf', 'rw2',
    'rwl', 'pef', 'srw', 'x3f', '3fr', 'erf', 'kdc', 'dcr', 'mrw', 'mef', 'mos', 'iiq',
  ]);
  const HEIC_EXT = new Set(['heic', 'heif', 'hif']);
  const VIDEO_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv']);
  const extOf = (name) => {
    const i = name.lastIndexOf('.');
    return i > 0 ? name.slice(i + 1).toLowerCase() : '';
  };
  function kindOf(name) {
    const x = extOf(name);
    if (IMAGE_EXT.has(x)) return 'image';
    if (RAW_EXT.has(x)) return 'raw';
    if (HEIC_EXT.has(x)) return 'heic';
    if (VIDEO_EXT.has(x)) return 'video';
    return null;
  }

  // ------------------------------------------------------------ byte source
  const BLOCK = 64 * 1024;

  /** Random access to a file through read(offset, length) → Promise<Uint8Array>.
   *  Small reads are served from cached 64 kB blocks; long runs go straight through. */
  class Source {
    constructor(read, size) {
      this.read = read;
      this.size = size;
      this.cache = new Map();
      this.reads = 0;
    }

    block(i) {
      let b = this.cache.get(i);
      if (!b) {
        this.reads++;
        b = this.read(i * BLOCK, BLOCK);
        this.cache.set(i, b);
        if (this.cache.size > 96) this.cache.delete(this.cache.keys().next().value);
      }
      return b;
    }

    async bytes(off, len) {
      if (!(off >= 0) || !(len > 0) || (this.size != null && off >= this.size)) return new Uint8Array(0);
      if (this.size != null) len = Math.min(len, this.size - off);
      if (len > 4 * BLOCK) {
        this.reads++;
        return this.read(off, len);
      }
      const first = Math.floor(off / BLOCK);
      const last = Math.floor((off + len - 1) / BLOCK);
      if (first === last) {
        const b = await this.block(first);
        const s = off - first * BLOCK;
        return b.subarray(Math.min(s, b.length), Math.min(b.length, s + len));
      }
      const out = new Uint8Array(len);
      let n = 0;
      for (let i = first; i <= last; i++) {
        const b = await this.block(i);
        const s = i === first ? off - first * BLOCK : 0;
        const e = Math.min(b.length, off + len - i * BLOCK);
        if (e > s) {
          out.set(b.subarray(s, e), n);
          n += e - s;
        }
        if (b.length < BLOCK) break;                 // end of file
      }
      return n === len ? out : out.subarray(0, n);
    }
  }

  // ---------------------------------------------------------------- bytes
  const u16 = (b, o, le) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
  const u32 = (b, o, le) => (le
    ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000
    : b[o] * 0x1000000 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]));
  const i32 = (b, o, le) => {
    const v = u32(b, o, le);
    return v > 0x7FFFFFFF ? v - 0x100000000 : v;
  };
  const u64 = (b, o) => u32(b, o, false) * 0x100000000 + u32(b, o + 4, false);
  const uN = (b, o, n) => (n === 0 ? 0 : n === 2 ? u16(b, o, false) : n === 4 ? u32(b, o, false) : n === 8 ? u64(b, o) : 0);
  const fourcc = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  const utf8 = new TextDecoder('utf-8');
  const latin1 = new TextDecoder('latin1');

  function text(bytes) {
    let end = bytes.indexOf(0);
    if (end < 0) end = bytes.length;
    const b = bytes.subarray(0, end);
    let s = utf8.decode(b);
    if (s.includes('�')) s = latin1.decode(b);
    return s.replace(/\s+/g, ' ').trim();
  }

  // ------------------------------------------------------------------ TIFF
  const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

  async function tiffHeader(src, base) {
    const h = await src.bytes(base, 8);
    if (h.length < 8) return null;
    let le;
    if (h[0] === 0x49 && h[1] === 0x49) le = true;
    else if (h[0] === 0x4D && h[1] === 0x4D) le = false;
    else return null;
    const magic = u16(h, 2, le);
    // 42: TIFF; 0x4F52 / 0x5352: Olympus ORF; 0x55: Panasonic RW2
    if (magic !== 42 && magic !== 0x4F52 && magic !== 0x5352 && magic !== 0x55) return null;
    return { le, magic, first: u32(h, 4, le) };
  }

  async function readIfd(src, base, off, le) {
    if (!off || off < 8 || (src.size != null && base + off + 2 > src.size)) return null;
    const head = await src.bytes(base + off, 2);
    if (head.length < 2) return null;
    const n = u16(head, 0, le);
    if (!n || n > 1000) return null;
    const body = await src.bytes(base + off + 2, n * 12 + 4);
    if (body.length < n * 12) return null;
    const entries = new Map();
    for (let k = 0; k < n; k++) {
      const p = k * 12;
      const type = u16(body, p + 2, le);
      if (!TYPE_SIZE[type]) continue;
      const tag = u16(body, p, le);
      const count = u32(body, p + 4, le);
      const size = TYPE_SIZE[type] * count;
      entries.set(tag, {
        tag, type, count, size,
        at: size <= 4 ? base + off + 2 + p + 8 : base + u32(body, p + 8, le),
        raw: body.slice(p + 8, p + 12),
      });
    }
    return { entries, next: body.length >= n * 12 + 4 ? u32(body, n * 12, le) : 0, off };
  }

  /** The value of an IFD entry: a string, a number, an array, or bytes. Rationals
   *  come back as { n, d } objects. */
  async function val(src, e, le, cap = 65536) {
    if (!e) return undefined;
    const bytes = e.size <= 4 ? e.raw : await src.bytes(e.at, Math.min(e.size, cap));
    const n = Math.min(e.count, Math.floor(bytes.length / (TYPE_SIZE[e.type] || 1)));
    const out = [];
    switch (e.type) {
      case 2: return text(bytes);
      case 1: case 7: return bytes.subarray(0, n);
      case 6: for (let k = 0; k < n; k++) out.push((bytes[k] << 24) >> 24); break;
      case 3: for (let k = 0; k < n; k++) out.push(u16(bytes, k * 2, le)); break;
      case 8: for (let k = 0; k < n; k++) out.push((u16(bytes, k * 2, le) << 16) >> 16); break;
      case 4: case 13: for (let k = 0; k < n; k++) out.push(u32(bytes, k * 4, le)); break;
      case 9: for (let k = 0; k < n; k++) out.push(i32(bytes, k * 4, le)); break;
      case 5: for (let k = 0; k < n; k++) out.push({ n: u32(bytes, k * 8, le), d: u32(bytes, k * 8 + 4, le) }); break;
      case 10: for (let k = 0; k < n; k++) out.push({ n: i32(bytes, k * 8, le), d: i32(bytes, k * 8 + 4, le) }); break;
      case 11: {
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        for (let k = 0; k < n; k++) out.push(dv.getFloat32(k * 4, le));
        break;
      }
      case 12: {
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        for (let k = 0; k < n; k++) out.push(dv.getFloat64(k * 8, le));
        break;
      }
      default: return undefined;
    }
    return e.count === 1 ? out[0] : out;
  }

  const isRat = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && 'n' in v && 'd' in v;
  const ratio = (v) => (isRat(v) ? (v.d ? v.n / v.d : NaN) : typeof v === 'number' ? v : NaN);
  const first = (v) => (Array.isArray(v) ? v[0] : v);

  /** All IFDs of a TIFF structure: the main chain, SubIFDs, and the Exif and GPS IFDs. */
  async function parseTiff(src, base) {
    const h = await tiffHeader(src, base);
    if (!h) return null;
    const le = h.le;
    const t = { le, base, magic: h.magic, ifds: [], ifd0: null, exif: null, gps: null };
    const seen = new Set();
    const addSubs = async (ifd, depth) => {
      const e = ifd.entries.get(0x014A);
      if (!e || depth > 2) return;
      const offs = [].concat(await val(src, e, le)).slice(0, 16);
      for (const o of offs) {
        if (typeof o !== 'number' || !o || seen.has(o)) continue;
        seen.add(o);
        const s = await readIfd(src, base, o, le);
        if (!s) continue;
        s.sub = true;
        t.ifds.push(s);
        await addSubs(s, depth + 1);
      }
    };
    let off = h.first;
    for (let k = 0; off && k < 10 && !seen.has(off); k++) {
      seen.add(off);
      const ifd = await readIfd(src, base, off, le);
      if (!ifd) break;
      ifd.index = k;
      t.ifds.push(ifd);
      if (k === 0) t.ifd0 = ifd;
      await addSubs(ifd, 0);
      off = ifd.next;
    }
    if (t.ifd0) {
      const ex = t.ifd0.entries.get(0x8769);
      if (ex) t.exif = await readIfd(src, base, await val(src, ex, le), le);
      const gp = t.ifd0.entries.get(0x8825);
      if (gp) t.gps = await readIfd(src, base, await val(src, gp, le), le);
    }
    return t;
  }

  function exifDate(s, sub, zone) {
    const m = /^\s*(\d{4})[:\-/.](\d{1,2})[:\-/.](\d{1,2})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s || '');
    if (!m) return null;
    const [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
    const se = Number(m[6] || 0);
    if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 60) return null;
    let ms = 0;
    const subs = String(sub || '').trim();
    if (/^\d+$/.test(subs)) ms = Math.round(Number('0.' + subs) * 1000) % 1000;
    const pad = (v, n = 2) => String(v).padStart(n, '0');
    const wall = `${pad(y, 4)}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(se)}`;
    const z = /^([+-])(\d{2}):?(\d{2})$/.exec(String(zone || '').trim());
    let epoch;
    if (z) {
      const sign = z[1] === '-' ? -1 : 1;
      epoch = Date.UTC(y, mo - 1, d, h, mi, se, ms) - sign * (Number(z[2]) * 60 + Number(z[3])) * 60000;
    } else {
      epoch = new Date(y, mo - 1, d, h, mi, se, ms).getTime();
    }
    if (!Number.isFinite(epoch)) return null;
    return { ms: epoch, wall, zone: z ? `${z[1]}${z[2]}:${z[3]}` : '' };
  }

  function gpsDeg(v, ref) {
    if (v === undefined || v === null) return NaN;
    const parts = [].concat(v).map(ratio);
    if (!parts.length || parts.some((x) => !Number.isFinite(x))) return NaN;
    let d = (parts[0] || 0) + (parts[1] || 0) / 60 + (parts[2] || 0) / 3600;
    if (/^[SW]/i.test(ref || '')) d = -d;
    return d;
  }

  const put = (out, k, v) => {
    if (v === undefined || v === null || v === '' || Number.isNaN(v) || out[k] !== undefined) return;
    out[k] = v;
  };

  /** Camera, exposure, date and place from a parsed TIFF/Exif structure. */
  async function summarize(src, t, out = {}) {
    const { le } = t;
    const ent = (ifd, tag) => ifd && ifd.entries.get(tag);
    const S = async (ifd, tag) => {
      const v = await val(src, ent(ifd, tag), le);
      return typeof v === 'string' && v && !/^\s*$/.test(v) ? v : undefined;
    };
    const N = async (ifd, tag) => {
      const v = await val(src, ent(ifd, tag), le);
      const x = ratio(first(v));
      return Number.isFinite(x) ? x : undefined;
    };
    const R = async (ifd, tag) => {                 // a rational, kept as { n, d }
      const p = first(await val(src, ent(ifd, tag), le));
      return isRat(p) && p.d ? p : undefined;
    };
    const i0 = t.ifd0;
    const ex = t.exif;
    put(out, 'make', await S(i0, 0x010F));
    put(out, 'model', await S(i0, 0x0110));
    const o = await N(i0, 0x0112);
    if (o >= 1 && o <= 8) put(out, 'orientation', o);
    put(out, 'software', await S(i0, 0x0131));
    put(out, 'artist', await S(i0, 0x013B));
    put(out, 'copyright', await S(i0, 0x8298));
    put(out, 'description', await S(i0, 0x010E));
    const taken = exifDate(await S(ex, 0x9003), await S(ex, 0x9291), await S(ex, 0x9011))
      || exifDate(await S(ex, 0x9004), await S(ex, 0x9292), await S(ex, 0x9012))
      || exifDate(await S(i0, 0x0132), await S(ex, 0x9290), await S(ex, 0x9010));
    put(out, 'taken', taken || undefined);
    const et = await R(ex, 0x829A);
    if (et && et.n > 0 && et.d > 0) put(out, 'exposure', et.n / et.d);
    put(out, 'fnumber', await N(ex, 0x829D));
    put(out, 'iso', (await N(ex, 0x8827)) || (await N(ex, 0x8833)));
    put(out, 'focal', await N(ex, 0x920A));
    put(out, 'focal35', await N(ex, 0xA405));
    const bias = await N(ex, 0x9204);
    if (bias !== undefined && Math.abs(bias) < 20) put(out, 'bias', bias);
    const flash = await N(ex, 0x9209);
    if (flash !== undefined) put(out, 'flash', flash);
    put(out, 'lensMake', await S(ex, 0xA433));
    put(out, 'lens', await S(ex, 0xA434));
    const pw = await N(ex, 0xA002);
    const ph = await N(ex, 0xA003);
    if (pw > 0 && ph > 0) {
      put(out, 'exifW', pw);
      put(out, 'exifH', ph);
    }
    if (t.gps) {
      const g = t.gps;
      const lat = gpsDeg(await val(src, ent(g, 2), le), await S(g, 1));
      const lon = gpsDeg(await val(src, ent(g, 4), le), await S(g, 3));
      if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 &&
          !(lat === 0 && lon === 0)) {
        const gps = { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
        const alt = await N(g, 6);
        if (Number.isFinite(alt)) {
          const below = await val(src, ent(g, 5), le);
          gps.alt = Math.round((first(below) === 1 ? -alt : alt) * 10) / 10;
        }
        put(out, 'gps', gps);
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ JPEG
  /** Walk a JPEG's header segments: Exif location, frame size, start of scan. */
  async function jpegHead(src, start = 0) {
    const head = await src.bytes(start, 4);
    if (head.length < 4 || head[0] !== 0xFF || head[1] !== 0xD8 || head[2] !== 0xFF) return null;
    const out = { start, exifBase: 0, w: 0, h: 0, sof: 0, sos: 0 };
    let p = start + 2;
    for (let guard = 0; guard < 500; guard++) {
      const m = await src.bytes(p, 4);
      if (m.length < 2 || m[0] !== 0xFF) break;
      const t = m[1];
      if (t === 0xFF) { p += 1; continue; }
      if (t === 0x01 || (t >= 0xD0 && t <= 0xD8)) { p += 2; continue; }
      if (t === 0xD9) break;
      if (m.length < 4) break;
      const len = (m[2] << 8) | m[3];
      if (len < 2) break;
      if (t === 0xDA) { out.sos = p; break; }
      if (t === 0xE1 && !out.exifBase && len >= 16) {
        const id = await src.bytes(p + 4, 6);
        if (id[0] === 0x45 && id[1] === 0x78 && id[2] === 0x69 && id[3] === 0x66 && id[4] === 0) out.exifBase = p + 10;
      } else if (t >= 0xC0 && t <= 0xCF && t !== 0xC4 && t !== 0xC8 && t !== 0xCC && !out.sof) {
        const f = await src.bytes(p + 4, 6);
        if (f.length >= 5) {
          out.sof = t;
          out.h = (f[1] << 8) | f[2];
          out.w = (f[3] << 8) | f[4];
        }
      }
      p += 2 + len;
    }
    return out;
  }

  /** Where a JPEG stream that starts at `start` ends (just after its EOI marker). */
  async function jpegEnd(src, sos, limit) {
    const CH = 256 * 1024;
    let p = sos + 2;
    const hl = await src.bytes(p, 2);
    if (hl.length < 2) return 0;
    p += (hl[0] << 8) | hl[1];
    const stop = Math.min(src.size == null ? Infinity : src.size, limit);
    let carry = false;
    while (p < stop) {
      const b = await src.bytes(p, Math.min(CH, stop - p));
      if (!b.length) break;
      if (carry && b[0] === 0xD9) return p + 1;
      for (let i = 0; i + 1 < b.length; i++) {
        if (b[i] === 0xFF && b[i + 1] === 0xD9) return p + i + 2;
      }
      carry = b[b.length - 1] === 0xFF;
      p += b.length;
    }
    return 0;
  }

  const displayable = (sof) => sof === 0xC0 || sof === 0xC1 || sof === 0xC2;

  // ------------------------------------------------------------- PNG etc.
  async function pngInfo(src) {
    const h = await src.bytes(0, 24);
    if (h.length < 24 || u32(h, 0, false) !== 0x89504E47) return null;
    const out = { w: u32(h, 16, false), h: u32(h, 20, false) };
    let p = 8;
    for (let k = 0; k < 64; k++) {
      const c = await src.bytes(p, 8);
      if (c.length < 8) break;
      const type = fourcc(c, 4);
      if (type === 'eXIf') { out.exifBase = p + 8; break; }
      if (type === 'IDAT' || type === 'IEND') break;
      p += 12 + u32(c, 0, false);
    }
    return out;
  }

  async function webpInfo(src) {
    const h = await src.bytes(0, 12);
    if (h.length < 12 || fourcc(h, 0) !== 'RIFF' || fourcc(h, 8) !== 'WEBP') return null;
    const out = {};
    let p = 12;
    for (let k = 0; k < 64 && (src.size == null || p + 8 <= src.size); k++) {
      const c = await src.bytes(p, 18);
      if (c.length < 8) break;
      const type = fourcc(c, 0);
      const len = u32(c, 4, true);
      const d = c.subarray(8);
      if (type === 'VP8X' && d.length >= 10) {
        out.w = 1 + (d[4] | (d[5] << 8) | (d[6] << 16));
        out.h = 1 + (d[7] | (d[8] << 8) | (d[9] << 16));
      } else if (type === 'VP8 ' && !out.w && d.length >= 10) {
        out.w = (d[6] | (d[7] << 8)) & 0x3FFF;
        out.h = (d[8] | (d[9] << 8)) & 0x3FFF;
      } else if (type === 'VP8L' && !out.w && d.length >= 5) {
        const b = (d[1] | (d[2] << 8) | (d[3] << 16)) + d[4] * 0x1000000;
        out.w = (b & 0x3FFF) + 1;
        out.h = (Math.floor(b / 16384) & 0x3FFF) + 1;
      } else if (type === 'EXIF') {
        const id = await src.bytes(p + 8, 6);
        out.exifBase = p + 8 + (id[0] === 0x45 && id[1] === 0x78 && id[2] === 0x69 && id[3] === 0x66 ? 6 : 0);
      }
      p += 8 + len + (len & 1);
    }
    return out;
  }

  async function gifInfo(src) {
    const h = await src.bytes(0, 10);
    if (h.length < 10 || h[0] !== 0x47 || h[1] !== 0x49 || h[2] !== 0x46) return null;
    return { w: u16(h, 6, true), h: u16(h, 8, true) };
  }

  async function bmpInfo(src) {
    const h = await src.bytes(0, 26);
    if (h.length < 26 || h[0] !== 0x42 || h[1] !== 0x4D) return null;
    const dib = u32(h, 14, true);
    if (dib === 12) return { w: u16(h, 18, true), h: u16(h, 20, true) };
    return { w: Math.abs(i32(h, 18, true)), h: Math.abs(i32(h, 22, true)) };
  }

  // ------------------------------------------------------------------ BMFF
  async function listBoxes(src, start, end, max = 256) {
    const out = [];
    let p = start;
    while (p + 8 <= end && out.length < max) {
      const h = await src.bytes(p, 16);
      if (h.length < 8) break;
      let size = u32(h, 0, false);
      let hdr = 8;
      if (size === 1) {
        if (h.length < 16) break;
        size = u64(h, 8);
        hdr = 16;
      } else if (size === 0) {
        size = end - p;
      }
      if (size < hdr) break;
      out.push({ type: fourcc(h, 4), off: p, size: Math.min(size, end - p), hdr });
      p += size;
    }
    return out;
  }

  /** Child boxes inside bytes already in memory. */
  function kids(b, start, end) {
    const out = [];
    let p = start;
    while (p + 8 <= end && out.length < 4096) {
      let size = u32(b, p, false);
      let hdr = 8;
      if (size === 1) {
        if (p + 16 > end) break;
        size = u64(b, p + 8);
        hdr = 16;
      } else if (size === 0) {
        size = end - p;
      }
      if (size < hdr || p + size > end) break;
      out.push({ type: fourcc(b, p + 4), off: p, size, hdr });
      p += size;
    }
    return out;
  }

  function cstr(b, p, end) {
    let q = p;
    while (q < end && b[q]) q++;
    return { s: latin1.decode(b.subarray(p, q)), next: q + 1 };
  }

  /** HEIF/AVIF image structure: primary item, its size and rotation, Exif location. */
  async function heifInfo(src) {
    const top = await listBoxes(src, 0, src.size == null ? 1 << 30 : src.size, 64);
    const meta = top.find((x) => x.type === 'meta');
    if (!meta || meta.size > 16 << 20) return null;
    const mb = await src.bytes(meta.off, meta.size);
    if (mb.length < meta.size) return null;
    let primary = 0;
    const items = new Map();
    const locs = new Map();
    const refs = [];
    const props = [];
    const assoc = new Map();
    let idat = null;
    for (const c of kids(mb, meta.hdr + 4, mb.length)) {
      const d = c.off + c.hdr;
      const end = c.off + c.size;
      if (c.type === 'pitm') {
        primary = mb[d] === 0 ? u16(mb, d + 4, false) : u32(mb, d + 4, false);
      } else if (c.type === 'iinf') {
        const v = mb[d];
        const start = d + 4 + (v === 0 ? 2 : 4);
        for (const e of kids(mb, start, end)) {
          if (e.type !== 'infe') continue;
          const q = e.off + e.hdr;
          const iv = mb[q];
          if (iv < 2) continue;
          const id = iv === 2 ? u16(mb, q + 4, false) : u32(mb, q + 4, false);
          const tq = q + 4 + (iv === 2 ? 2 : 4) + 2;
          items.set(id, { type: fourcc(mb, tq) });
        }
      } else if (c.type === 'iloc') {
        const v = mb[d];
        let q = d + 4;
        const offSize = mb[q] >> 4;
        const lenSize = mb[q] & 15;
        const baseSize = mb[q + 1] >> 4;
        const idxSize = v === 1 || v === 2 ? mb[q + 1] & 15 : 0;
        q += 2;
        const count = v < 2 ? u16(mb, q, false) : u32(mb, q, false);
        q += v < 2 ? 2 : 4;
        for (let k = 0; k < count && q < end; k++) {
          const id = v < 2 ? u16(mb, q, false) : u32(mb, q, false);
          q += v < 2 ? 2 : 4;
          let method = 0;
          if (v === 1 || v === 2) {
            method = u16(mb, q, false) & 15;
            q += 2;
          }
          q += 2;                                    // data_reference_index
          const baseOff = uN(mb, q, baseSize);
          q += baseSize;
          const n = u16(mb, q, false);
          q += 2;
          const extents = [];
          for (let j = 0; j < n; j++) {
            q += idxSize;
            const eo = uN(mb, q, offSize);
            q += offSize;
            const el = uN(mb, q, lenSize);
            q += lenSize;
            extents.push([baseOff + eo, el]);
          }
          locs.set(id, { method, extents });
        }
      } else if (c.type === 'iref') {
        const v = mb[d];
        for (const r of kids(mb, d + 4, end)) {
          let q = r.off + r.hdr;
          const from = v === 0 ? u16(mb, q, false) : u32(mb, q, false);
          q += v === 0 ? 2 : 4;
          const n = u16(mb, q, false);
          q += 2;
          const to = [];
          for (let j = 0; j < n; j++) {
            to.push(v === 0 ? u16(mb, q, false) : u32(mb, q, false));
            q += v === 0 ? 2 : 4;
          }
          refs.push({ type: r.type, from, to });
        }
      } else if (c.type === 'iprp') {
        for (const pc of kids(mb, d, end)) {
          if (pc.type === 'ipco') {
            for (const pr of kids(mb, pc.off + pc.hdr, pc.off + pc.size)) props.push({ ...pr, b: mb });
          } else if (pc.type === 'ipma') {
            const v = mb[pc.off + pc.hdr];
            const flags = mb[pc.off + pc.hdr + 3];
            let q = pc.off + pc.hdr + 4;
            const n = u32(mb, q, false);
            q += 4;
            for (let j = 0; j < n && q < pc.off + pc.size; j++) {
              const id = v < 1 ? u16(mb, q, false) : u32(mb, q, false);
              q += v < 1 ? 2 : 4;
              const m = mb[q++];
              const list = [];
              for (let k = 0; k < m; k++) {
                if (flags & 1) {
                  list.push(u16(mb, q, false) & 0x7FFF);
                  q += 2;
                } else {
                  list.push(mb[q] & 0x7F);
                  q += 1;
                }
              }
              assoc.set(id, list);
            }
          }
        }
      } else if (c.type === 'idat') {
        idat = { off: meta.off + d, size: c.size - c.hdr };
      }
    }
    // The size as shown: the coded size (ispe), then each crop (clap) and rotation (irot)
    // in the order the file lists them.
    const out = { w: 0, h: 0, rot: 0, mirror: -1, exifBase: 0, primaryType: '' };
    const pi = items.get(primary);
    if (pi) out.primaryType = pi.type;
    for (const ix of assoc.get(primary) || []) {
      const p = props[ix - 1];
      if (!p) continue;
      const q = p.off + p.hdr;
      if (p.type === 'ispe') {
        out.w = u32(mb, q + 4, false);
        out.h = u32(mb, q + 8, false);
      } else if (p.type === 'clap') {
        const wn = u32(mb, q, false);
        const wd = u32(mb, q + 4, false);
        const hn = u32(mb, q + 8, false);
        const hd = u32(mb, q + 12, false);
        if (wd && hd && wn && hn) {
          out.w = Math.round(wn / wd);
          out.h = Math.round(hn / hd);
        }
      } else if (p.type === 'irot') {
        out.rot = (mb[q] & 3) * 90;                 // counter-clockwise
        if (out.rot % 180) [out.w, out.h] = [out.h, out.w];
      } else if (p.type === 'imir') {
        out.mirror = mb[q] & 1;
      }
    }
    // Exif: the item described by ("cdsc") the primary image, else any Exif item.
    let exifId = 0;
    for (const r of refs) {
      if (r.type === 'cdsc' && r.to.includes(primary) && items.get(r.from) && items.get(r.from).type === 'Exif') exifId = r.from;
    }
    if (!exifId) for (const [id, it] of items) if (it.type === 'Exif') { exifId = id; break; }
    const loc = exifId && locs.get(exifId);
    if (loc && loc.extents.length) {
      const startAt = (loc.method === 1 ? (idat ? idat.off : NaN) : 0) + loc.extents[0][0];
      if (Number.isFinite(startAt)) {
        const lead = await src.bytes(startAt, 24);
        if (lead.length >= 12) {
          const skip = u32(lead, 0, false);
          const tryAt = [4 + skip, 4, 10, 0];
          for (const k of tryAt) {
            if (k + 4 > lead.length) continue;
            if ((lead[k] === 0x49 && lead[k + 1] === 0x49 && lead[k + 2] === 42 && lead[k + 3] === 0) ||
                (lead[k] === 0x4D && lead[k + 1] === 0x4D && lead[k + 2] === 0 && lead[k + 3] === 42)) {
              out.exifBase = startAt + k;
              break;
            }
          }
        }
      }
    }
    return out;
  }

  // ----------------------------------------------------------------- video
  const QT_EPOCH = Date.UTC(1904, 0, 1);
  const MKV_EPOCH = Date.UTC(2001, 0, 1);

  function iso6709(s) {
    const m = /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/.exec(String(s || '').trim());
    if (!m) return null;
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    const out = { lat, lon };
    if (m[3]) out.alt = Number(m[3]);
    return out;
  }

  function isoDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?/.exec(String(s || '').trim());
    if (!m) return null;
    const [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
    const se = Number(m[6] || 0);
    if (y < 1900 || y > 2200) return null;
    const pad = (v, n = 2) => String(v).padStart(n, '0');
    const wall = `${pad(y, 4)}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(se)}`;
    let ms;
    let zone = '';
    if (m[7] === 'Z') {
      ms = Date.UTC(y, mo - 1, d, h, mi, se);
      return { ms, wall: '', zone: 'Z' };          // a moment in UTC: shown in local time
    }
    if (m[7]) {
      const z = /([+-])(\d{2}):?(\d{2})/.exec(m[7]);
      const sign = z[1] === '-' ? -1 : 1;
      ms = Date.UTC(y, mo - 1, d, h, mi, se) - sign * (Number(z[2]) * 60 + Number(z[3])) * 60000;
      zone = `${z[1]}${z[2]}:${z[3]}`;
    } else {
      ms = new Date(y, mo - 1, d, h, mi, se).getTime();
    }
    return Number.isFinite(ms) ? { ms, wall, zone } : null;
  }

  async function mp4Info(src) {
    const top = await listBoxes(src, 0, src.size == null ? 1 << 30 : src.size, 128);
    const moov = top.find((x) => x.type === 'moov');
    if (!moov || moov.size > 48 << 20) return null;
    const b = await src.bytes(moov.off, moov.size);
    if (b.length < moov.size) return null;
    const out = {};
    const keys = [];
    const visit = (start, end, depth, path) => {
      for (const c of kids(b, start, end)) {
        const d = c.off + c.hdr;
        const e = c.off + c.size;
        if (c.type === 'mvhd') {
          const v = b[d];
          const created = v === 1 ? u64(b, d + 4) : u32(b, d + 4, false);
          const scale = v === 1 ? u32(b, d + 20, false) : u32(b, d + 12, false);
          const dur = v === 1 ? u64(b, d + 24) : u32(b, d + 16, false);
          if (created > 0) {
            const ms = QT_EPOCH + created * 1000;
            if (ms > Date.UTC(1971, 0, 1) && ms < Date.UTC(2200, 0, 1)) out.mvhd = ms;
          }
          if (scale > 0 && dur > 0 && dur < 0xFFFFFFFF) out.duration = dur / scale;
        } else if (c.type === 'trak') {
          const tr = { };
          for (const t of kids(b, d, e)) {
            const td = t.off + t.hdr;
            if (t.type === 'tkhd') {
              const v = b[td];
              const mat = td + (v === 1 ? 52 : 40);
              const w = u32(b, td + (v === 1 ? 88 : 76), false) / 65536;
              const h = u32(b, td + (v === 1 ? 92 : 80), false) / 65536;
              const a = i32(b, mat, false);
              const bb = i32(b, mat + 4, false);
              tr.w = Math.round(w);
              tr.h = Math.round(h);
              tr.rot = a === 0 && Math.abs(bb) === 65536 ? 90 : 0;
            } else if (t.type === 'mdia') {
              for (const m of kids(b, td, t.off + t.size)) {
                if (m.type === 'hdlr') tr.handler = fourcc(b, m.off + m.hdr + 8);
              }
            }
          }
          if (tr.handler === 'vide' && tr.w && !out.w) {
            out.w = tr.rot ? tr.h : tr.w;
            out.h = tr.rot ? tr.w : tr.h;
          }
        } else if (c.type === 'udta' && depth < 3) {
          for (const u of kids(b, d, e)) {
            if (u.type === 'meta') {
              const ud = u.off + u.hdr;
              visit(fourcc(b, ud + 4) === 'hdlr' ? ud : ud + 4, u.off + u.size, depth + 1, 'udta-meta');
            } else if (u.type.charCodeAt(0) === 0xA9) {       // QuickTime "©day" style atoms
              const q = u.off + u.hdr;
              let s = '';
              if (u.size - u.hdr >= 4 && fourcc(b, q + 4) !== 'data') {
                const len = u16(b, q, false);
                s = text(b.subarray(q + 4, Math.min(q + 4 + len, u.off + u.size)));
              } else {
                const dk = kids(b, q, u.off + u.size).find((x) => x.type === 'data');
                if (dk) s = text(b.subarray(dk.off + dk.hdr + 8, dk.off + dk.size));
              }
              if (s) out['qt' + u.type.slice(1)] = s;
            }
          }
        } else if (c.type === 'meta' && depth < 3) {
          // QuickTime's meta has no version/flags field; ISO's does.
          const qt = fourcc(b, d + 4) === 'hdlr';
          visit(qt ? d : d + 4, e, depth + 1, 'meta');
        } else if (c.type === 'keys') {
          const n = u32(b, d + 4, false);
          let q = d + 8;
          for (let k = 0; k < n && q + 8 <= e; k++) {
            const size = u32(b, q, false);
            if (size < 8) break;
            keys.push(latin1.decode(b.subarray(q + 8, q + size)));
            q += size;
          }
        } else if (c.type === 'ilst') {
          for (const it of kids(b, d, e)) {
            const idx = u32(b, it.off + 4, false);
            const dk = kids(b, it.off + it.hdr, it.off + it.size).find((x) => x.type === 'data');
            if (!dk) continue;
            const s = text(b.subarray(dk.off + dk.hdr + 8, dk.off + dk.size));
            const key = idx >= 1 && idx <= keys.length ? keys[idx - 1] : it.type;
            if (s) out['key:' + key] = s;
          }
        }
      }
    };
    visit(moov.hdr, b.length, 0, 'moov');
    const res = { w: out.w || 0, h: out.h || 0, duration: out.duration };
    const apple = out['key:com.apple.quicktime.creationdate'] || out['key:©day'] || out.qtday;
    res.taken = (apple && isoDate(apple)) || (out.mvhd ? { ms: out.mvhd, wall: '', zone: 'Z' } : null);
    const loc = out['key:com.apple.quicktime.location.ISO6709'] || out.qtxyz || out['key:©xyz'];
    const g = loc && iso6709(loc);
    if (g) res.gps = g;
    res.make = out['key:com.apple.quicktime.make'] || out.qtmak || undefined;
    res.model = out['key:com.apple.quicktime.model'] || out.qtmod || undefined;
    res.software = out['key:com.apple.quicktime.software'] || out.qtswr || undefined;
    return res;
  }

  function ebmlVint(b, p) {
    const first = b[p];
    if (first === undefined) return null;
    let len = 1;
    let mask = 0x80;
    while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
    if (len > 8 || p + len > b.length) return null;
    let v = first & (mask - 1);
    let allOnes = v === mask - 1;
    for (let k = 1; k < len; k++) {
      v = v * 256 + b[p + k];
      if (b[p + k] !== 0xFF) allOnes = false;
    }
    return { len, v: allOnes ? -1 : v };
  }

  function ebmlId(b, p) {
    const first = b[p];
    if (first === undefined) return null;
    let len = 1;
    let mask = 0x80;
    while (len <= 4 && !(first & mask)) { len++; mask >>= 1; }
    if (len > 4 || p + len > b.length) return null;
    let id = 0;
    for (let k = 0; k < len; k++) id = id * 256 + b[p + k];
    return { len, id };
  }

  async function mkvInfo(src) {
    const b = await src.bytes(0, 512 * 1024);
    if (b.length < 4 || u32(b, 0, false) !== 0x1A45DFA3) return null;
    const out = {};
    let scale = 1e6;
    let dur = NaN;
    const uint = (p, n) => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + b[p + k]; return v; };
    const walk = (p, end, depth) => {
      while (p < end && p < b.length) {
        const id = ebmlId(b, p);
        if (!id) return;
        const sz = ebmlVint(b, p + id.len);
        if (!sz) return;
        const d = p + id.len + sz.len;
        const e = sz.v < 0 ? end : Math.min(end, d + sz.v);
        switch (id.id) {
          case 0x18538067: case 0x1549A966: case 0x1654AE6B: case 0xAE: case 0xE0:
            if (depth < 5) walk(d, e, depth + 1);
            break;
          case 0x1F43B675: return;                   // Cluster: media data starts
          case 0x2AD7B1: scale = uint(d, e - d); break;
          case 0x4489: {
            const dv = new DataView(b.buffer, b.byteOffset + d, e - d);
            dur = e - d === 4 ? dv.getFloat32(0) : e - d === 8 ? dv.getFloat64(0) : NaN;
            break;
          }
          case 0x4461: {
            if (e - d === 8) {
              const hi = i32(b, d, false);
              const lo = u32(b, d + 4, false);
              const ns = hi * 4294967296 + lo;
              out.taken = { ms: MKV_EPOCH + Math.round(ns / 1e6), wall: '', zone: 'Z' };
            }
            break;
          }
          case 0xB0: if (!out.w) out.w = uint(d, e - d); break;
          case 0xBA: if (!out.h) out.h = uint(d, e - d); break;
          default: break;
        }
        if (sz.v < 0) return;
        p = e;
      }
    };
    walk(0, b.length, 0);
    if (Number.isFinite(dur) && dur > 0) out.duration = (dur * scale) / 1e9;
    return out;
  }

  // ------------------------------------------------------------------- RAW
  const RAF_MAGIC = 'FUJIFILMCCD-RAW';
  const CR3_META = [0x85, 0xc0, 0xb6, 0x87, 0x82, 0x0f, 0x11, 0xe0, 0x81, 0x11, 0xf4, 0xce, 0x46, 0x2b, 0x6a, 0x48];
  const CR3_PRVW = [0xea, 0xf4, 0x2b, 0x5e, 0x1c, 0x98, 0x4b, 0x88, 0xb9, 0xfb, 0xb7, 0xdc, 0x40, 0x6e, 0x4d, 0x16];
  const sameBytes = (b, o, arr) => arr.every((v, k) => b[o + k] === v);

  /** JPEG previews a TIFF-based RAW file points at: [{off, len}] */
  async function tiffPreviews(src, t) {
    const out = [];
    const { le } = t;
    for (const ifd of t.ifds) {
      const e = (tag) => ifd.entries.get(tag);
      const jo = e(0x0201);
      const jl = e(0x0202);
      if (jo && jl) {
        const o = first(await val(src, jo, le));
        const l = first(await val(src, jl, le));
        if (o > 0 && l > 0) out.push({ off: t.base + o, len: l });
      }
      const comp = first(await val(src, e(0x0103), le));
      const photo = first(await val(src, e(0x0106), le));
      if ((comp === 6 || comp === 7) && photo !== 32803 && photo !== 34892) {
        const so = [].concat(await val(src, e(0x0111), le));
        const sc = [].concat(await val(src, e(0x0117), le));
        if (so.length === 1 && sc.length === 1 && so[0] > 0 && sc[0] > 0) out.push({ off: t.base + so[0], len: sc[0] });
      }
      const rw2 = e(0x002E);                          // Panasonic JpgFromRaw
      if (rw2 && rw2.size > 1000) out.push({ off: rw2.at, len: rw2.size });
    }
    return out;
  }

  /** Look for JPEG streams anywhere in the file (for RAW formats we don't parse). */
  async function scanJpegs(src, limit = 48) {
    const CH = 1 << 20;
    const found = [];
    const size = src.size || 0;
    for (let p = 0; p < size && found.length < limit; p += CH - 3) {
      const b = await src.bytes(p, CH);
      for (let i = 0; i + 3 < b.length && found.length < limit; i++) {
        if (b[i] === 0xFF && b[i + 1] === 0xD8 && b[i + 2] === 0xFF) {
          const m = b[i + 3];
          if (m === 0xE0 || m === 0xE1 || m === 0xDB || m === 0xC4 || m === 0xC0 || m === 0xDD || m === 0xFE) {
            found.push({ off: p + i, len: 0 });
          }
        }
      }
      if (b.length < CH) break;
    }
    return found;
  }

  /** Check JPEG candidates, keep the largest displayable one, and find its length. */
  async function bestJpeg(src, cands) {
    let best = null;
    const seen = new Set();
    for (const c of cands) {
      if (seen.has(c.off) || (src.size != null && c.off >= src.size)) continue;
      seen.add(c.off);
      const j = await jpegHead(src, c.off);
      if (!j || !displayable(j.sof) || j.w < 32 || j.h < 32 || !j.sos) continue;
      const area = j.w * j.h;
      if (!best || area > best.w * best.h) best = { off: c.off, len: c.len, w: j.w, h: j.h, sos: j.sos };
    }
    if (!best) return null;
    if (!best.len || (src.size != null && best.off + best.len > src.size)) {
      const end = await jpegEnd(src, best.sos, src.size == null ? best.off + (64 << 20) : src.size);
      if (!end) return null;
      best.len = end - best.off;
    }
    delete best.sos;
    return best;
  }

  async function rawInfo(src, ext) {
    const head = await src.bytes(0, 128);
    const out = { raw: true, previews: [] };
    if (latin1.decode(head.subarray(0, 15)) === RAF_MAGIC) {
      const jo = u32(head, 84, false);
      const jl = u32(head, 88, false);
      if (jo > 0 && jl > 0) {
        out.previews.push({ off: jo, len: jl });
        const j = await jpegHead(src, jo);
        if (j && j.exifBase) {
          const t = await parseTiff(src, j.exifBase);
          if (t) await summarize(src, t, out);
        }
      }
      return out;
    }
    if (head.length >= 12 && fourcc(head, 4) === 'ftyp') {  // Canon CR3
      const top = await listBoxes(src, 0, src.size, 64);
      for (const box of top) {
        if (box.type === 'moov') {
          const mb = await src.bytes(box.off, Math.min(box.size, 4 << 20));
          for (const c of kids(mb, box.hdr, mb.length)) {
            if (c.type !== 'uuid' || !sameBytes(mb, c.off + c.hdr, CR3_META)) continue;
            const parts = {};
            for (const k of kids(mb, c.off + c.hdr + 16, c.off + c.size)) {
              if (/^CMT[1-4]$/.test(k.type)) {
                parts[k.type] = await parseTiff(src, box.off + k.off + k.hdr);
              } else if (k.type === 'THMB') {
                const s = box.off + k.off + k.hdr;
                const tb = await src.bytes(s, 64);
                const at = tb.findIndex((v, i) => v === 0xFF && tb[i + 1] === 0xD8);
                if (at >= 0) out.previews.push({ off: s + at, len: 0 });
              }
            }
            const t1 = parts.CMT1;
            if (t1) {
              const t = { le: t1.le, base: t1.base, ifd0: t1.ifd0, exif: parts.CMT2 && parts.CMT2.ifd0, gps: parts.CMT4 && parts.CMT4.ifd0 };
              await summarize(src, t, out);
            }
          }
        } else if (box.type === 'uuid') {
          const ub = await src.bytes(box.off + box.hdr, 96);
          if (!sameBytes(ub, 0, CR3_PRVW)) continue;
          for (let k = 16; k + 8 <= ub.length; k++) {
            if (ub[k] !== 0x50 || fourcc(ub, k) !== 'PRVW') continue;
            const boxStart = box.off + box.hdr + k - 4;
            const size = u32(ub, k - 4, false);
            const pb = await src.bytes(boxStart + 8, 64);
            const at = pb.findIndex((v, i) => v === 0xFF && pb[i + 1] === 0xD8);
            if (at >= 0) out.previews.push({ off: boxStart + 8 + at, len: Math.max(0, size - 8 - at) });
            break;
          }
        }
      }
      return out;
    }
    const t = await parseTiff(src, 0);
    if (t) {
      await summarize(src, t, out);
      out.previews.push(...await tiffPreviews(src, t));
      if (t.magic === 0x55 && out.previews.length) {       // RW2: Exif lives in the embedded JPEG
        const j = await jpegHead(src, out.previews[out.previews.length - 1].off);
        if (j && j.exifBase) {
          const t2 = await parseTiff(src, j.exifBase);
          if (t2) await summarize(src, t2, out);
        }
      }
    }
    return out;
  }

  /** The best embedded JPEG preview of a RAW file: {off, len, w, h, orientation} or null. */
  async function rawPreview(src, info) {
    const r = info && info.previews ? info : await rawInfo(src);
    let best = await bestJpeg(src, r.previews || []);
    if (!best || Math.max(best.w, best.h) < 640) {
      const scanned = await bestJpeg(src, await scanJpegs(src));
      if (scanned && (!best || scanned.w * scanned.h > best.w * best.h)) best = scanned;
    }
    if (!best) return null;
    best.orientation = r.orientation || 0;
    return best;
  }

  // ------------------------------------------------------------ Exif writing
  /** A minimal APP1 Exif segment holding only an Orientation tag. */
  function orientationSegment(o) {
    const seg = new Uint8Array(2 + 2 + 6 + 8 + 2 + 12 + 4);
    const dv = new DataView(seg.buffer);
    seg[0] = 0xFF; seg[1] = 0xE1;
    dv.setUint16(2, seg.length - 2);
    seg.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);
    const T = 10;
    seg.set([0x4D, 0x4D, 0, 42], T);
    dv.setUint32(T + 4, 8);
    dv.setUint16(T + 8, 1);
    dv.setUint16(T + 10, 0x0112);
    dv.setUint16(T + 12, 3);
    dv.setUint32(T + 14, 1);
    dv.setUint16(T + 18, o);
    dv.setUint32(T + 22, 0);
    return seg;
  }

  /** A copy of a JPEG with any Exif segment replaced by one that only sets the
   *  orientation (used to show RAW previews the right way up). */
  function withOrientation(jpeg, o) {
    if (!(o >= 2 && o <= 8) || jpeg.length < 4 || jpeg[0] !== 0xFF || jpeg[1] !== 0xD8) return jpeg;
    const keep = [];
    let i = 2;
    while (i + 4 <= jpeg.length && jpeg[i] === 0xFF) {
      const m = jpeg[i + 1];
      if (m === 0xDA || m === 0xD9) break;
      if (m === 0xFF) { i++; continue; }
      if (m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { i += 2; continue; }
      const len = (jpeg[i + 2] << 8) | jpeg[i + 3];
      if (len < 2) break;
      const isExif = m === 0xE1 && jpeg[i + 4] === 0x45 && jpeg[i + 5] === 0x78 && jpeg[i + 6] === 0x69 && jpeg[i + 7] === 0x66;
      if (!isExif) keep.push(jpeg.subarray(i, i + 2 + len));
      i += 2 + len;
    }
    const seg = orientationSegment(o);
    const rest = jpeg.subarray(i);
    const total = 2 + seg.length + keep.reduce((n, k) => n + k.length, 0) + rest.length;
    const out = new Uint8Array(total);
    out.set([0xFF, 0xD8], 0);
    let p = 2;
    const app0 = keep.length && keep[0][1] === 0xE0 ? keep.shift() : null;
    if (app0) { out.set(app0, p); p += app0.length; }
    out.set(seg, p); p += seg.length;
    for (const k of keep) { out.set(k, p); p += k.length; }
    out.set(rest, p);
    return out;
  }

  // ------------------------------------------------------------------ main
  const sniff = (h) => {
    if (h[0] === 0xFF && h[1] === 0xD8 && h[2] === 0xFF) return 'jpeg';
    if (h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4E && h[3] === 0x47) return 'png';
    if (h[0] === 0x47 && h[1] === 0x49 && h[2] === 0x46) return 'gif';
    if (h[0] === 0x42 && h[1] === 0x4D) return 'bmp';
    if (h.length >= 12 && fourcc(h, 0) === 'RIFF' && fourcc(h, 8) === 'WEBP') return 'webp';
    if (h.length >= 12 && fourcc(h, 4) === 'ftyp') return 'bmff';
    if (h[0] === 0x1A && h[1] === 0x45 && h[2] === 0xDF && h[3] === 0xA3) return 'mkv';
    if ((h[0] === 0x49 && h[1] === 0x49) || (h[0] === 0x4D && h[1] === 0x4D)) return 'tiff';
    return '';
  };

  /** Everything worth showing about a file. Never throws for odd files: whatever
   *  could be read is returned, possibly just { kind }. */
  async function info(src, name) {
    const kind = kindOf(name) || 'image';
    const out = { kind };
    const head = await src.bytes(0, 32);
    const type = sniff(head);
    try {
      if (kind === 'raw' || (type === 'tiff' && kind !== 'image')) {
        const r = await rawInfo(src, extOf(name));
        Object.assign(out, r);
        const p = await rawPreview(src, r);
        delete out.previews;
        if (p) {
          out.preview = p;
          out.w = out.exifW || p.w;
          out.h = out.exifH || p.h;
        }
      } else if (type === 'jpeg') {
        const j = await jpegHead(src, 0);
        if (j) {
          out.w = j.w;
          out.h = j.h;
          if (j.exifBase) {
            const t = await parseTiff(src, j.exifBase);
            if (t) await summarize(src, t, out);
          }
        }
      } else if (type === 'png' || type === 'webp' || type === 'gif' || type === 'bmp') {
        const r = type === 'png' ? await pngInfo(src) : type === 'webp' ? await webpInfo(src)
          : type === 'gif' ? await gifInfo(src) : await bmpInfo(src);
        if (r) {
          out.w = r.w;
          out.h = r.h;
          if (r.exifBase) {
            const t = await parseTiff(src, r.exifBase);
            if (t) await summarize(src, t, out);
          }
        }
      } else if (kind === 'video') {
        Object.assign(out, (type === 'mkv' ? await mkvInfo(src) : await mp4Info(src)) || {});
        out.oriented = true;
      } else if (type === 'bmff') {
        const h = await heifInfo(src);
        if (h) {
          out.w = h.w;
          out.h = h.h;
          out.irot = h.rot;
          out.oriented = true;
          if (h.exifBase) {
            const t = await parseTiff(src, h.exifBase);
            if (t) {
              await summarize(src, t, out);
              delete out.orientation;                // HEIF's irot/imir win over Exif
            }
          }
        }
      } else if (type === 'tiff') {
        const t = await parseTiff(src, 0);
        if (t) await summarize(src, t, out);
      }
    } catch (err) {
      out.error = String((err && err.message) || err);
    }
    if (!out.w && out.exifW) {
      out.w = out.exifW;
      out.h = out.exifH;
    }
    if (!out.oriented && out.orientation >= 5 && out.w && out.h) {
      const w = out.w;                                // the size as shown, the right way up
      out.w = out.h;
      out.h = w;
    }
    delete out.exifW;
    delete out.exifH;
    delete out.oriented;
    return out;
  }

  return {
    Source, info, rawInfo, rawPreview, heifInfo, mp4Info, mkvInfo, jpegHead, parseTiff, summarize,
    withOrientation, orientationSegment, exifDate, isoDate, kindOf, extOf, IMAGE_EXT, RAW_EXT, HEIC_EXT, VIDEO_EXT,
  };
})();

if (typeof module === 'object' && module.exports) module.exports = FsvMeta;
