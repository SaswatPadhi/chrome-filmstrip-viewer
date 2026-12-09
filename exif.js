/*
 * Minimal JPEG Exif helpers for Filmstrip Viewer.
 *
 * Copies the camera metadata (date taken, camera, exposure, GPS…) from an
 * original JPEG into an edited one. The orientation is reset to "normal"
 * because the edited pixels are already upright, the pixel size is updated,
 * and the embedded thumbnail is unlinked so it can't show the old picture.
 */
var FilmstripExif = (() => {
  'use strict';

  /** The whole APP1 "Exif" segment (FF E1 …) of a JPEG, or null. */
  function extract(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
    let i = 2;
    while (i + 4 <= bytes.length) {
      if (bytes[i] !== 0xFF) return null;
      const m = bytes[i + 1];
      if (m === 0xFF) { i += 1; continue; }                          // fill byte
      if (m === 0x01 || (m >= 0xD0 && m <= 0xD8)) { i += 2; continue; } // markers without a length
      if (m === 0xDA || m === 0xD9) return null;                     // image data starts: no Exif
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (len < 2 || i + 2 + len > bytes.length) return null;
      if (m === 0xE1 && len >= 16 &&
          bytes[i + 4] === 0x45 && bytes[i + 5] === 0x78 && bytes[i + 6] === 0x69 &&
          bytes[i + 7] === 0x66 && bytes[i + 8] === 0 && bytes[i + 9] === 0) {
        return bytes.slice(i, i + 2 + len);
      }
      i += 2 + len;
    }
    return null;
  }

  /** A copy of an Exif segment with Orientation = 1, the new pixel size and no IFD1. */
  function patch(segment, width, height) {
    const out = segment.slice();
    const T = 10;                                    // TIFF header starts after FF E1 len "Exif\0\0"
    if (out.length < T + 8) return out;
    const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
    const order = dv.getUint16(T);
    if (order !== 0x4949 && order !== 0x4D4D) return out;
    const le = order === 0x4949;
    const size = out.length - T;
    const u16 = (o) => dv.getUint16(T + o, le);
    const u32 = (o) => dv.getUint32(T + o, le);
    const w16 = (o, v) => dv.setUint16(T + o, v, le);
    const w32 = (o, v) => dv.setUint32(T + o, v, le);
    const ifd = (off) => {
      if (!off || off + 2 > size) return null;
      const n = u16(off);
      const next = off + 2 + n * 12;
      if (next + 4 > size) return null;
      const entries = [];
      for (let k = 0; k < n; k++) entries.push(off + 2 + k * 12);
      return { entries, next };
    };
    const setSize = (e, v) => {
      if (u32(e + 4) !== 1) return;
      const type = u16(e + 2);
      if (type === 4) w32(e + 8, v);
      else if (type === 3 && v <= 0xFFFF) w16(e + 8, v);
    };

    const ifd0 = ifd(u32(4));
    if (!ifd0) return out;
    let exifOff = 0;
    for (const e of ifd0.entries) {
      const tag = u16(e);
      if (tag === 0x0112 && u16(e + 2) === 3) w16(e + 8, 1);   // Orientation: top-left
      else if (tag === 0x0100) setSize(e, width);             // ImageWidth
      else if (tag === 0x0101) setSize(e, height);            // ImageLength
      else if (tag === 0x8769) exifOff = u32(e + 8);          // pointer to the Exif sub-IFD
    }
    w32(ifd0.next, 0);                                        // unlink IFD1 (old thumbnail)
    const sub = ifd(exifOff);
    if (sub) {
      for (const e of sub.entries) {
        const tag = u16(e);
        if (tag === 0xA002) setSize(e, width);                // PixelXDimension
        else if (tag === 0xA003) setSize(e, height);          // PixelYDimension
      }
    }
    return out;
  }

  /** Put an Exif segment right after SOI, replacing the encoder's own APP0/APP1. */
  function insert(jpeg, segment) {
    if (!segment || jpeg.length < 4 || jpeg[0] !== 0xFF || jpeg[1] !== 0xD8) return jpeg;
    let i = 2;
    while (i + 4 <= jpeg.length && jpeg[i] === 0xFF && (jpeg[i + 1] === 0xE0 || jpeg[i + 1] === 0xE1)) {
      i += 2 + ((jpeg[i + 2] << 8) | jpeg[i + 3]);
    }
    const out = new Uint8Array(2 + segment.length + (jpeg.length - i));
    out.set(jpeg.subarray(0, 2), 0);
    out.set(segment, 2);
    out.set(jpeg.subarray(i), 2 + segment.length);
    return out;
  }

  return { extract, patch, insert };
})();
