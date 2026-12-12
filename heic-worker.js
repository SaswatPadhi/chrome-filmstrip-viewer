/*
 * Filmstrip Viewer: HEIC decoding worker.
 *
 * Runs libheif (vendor/libheif) off the reader page's main thread and turns a HEIC
 * file into a JPEG, PNG or WebP that Chrome can show, optionally scaled down.
 */
'use strict';
importScripts('vendor/libheif/libheif.js');

let lib = null;
let decoder = null;

async function load() {
  if (lib) return lib;
  const wasm = new Uint8Array(await (await fetch('vendor/libheif/libheif.wasm')).arrayBuffer());
  let m = self.libheif({ wasmBinary: wasm });
  if (m && typeof m.then === 'function') m = await m;
  if (m && m.ready && typeof m.ready.then === 'function') await m.ready;
  lib = m;
  decoder = new lib.HeifDecoder();
  return lib;
}

async function decode(bytes) {
  const L = await load();
  const images = decoder.decode(bytes);
  if (!images || !images.length) throw new Error("libheif found no picture in this file");
  const img = images.find((i) => i.is_primary()) || images[0];
  const res = await L.heif_js_decode_image2(img.handle, L.heif_colorspace.heif_colorspace_RGB,
    L.heif_chroma.heif_chroma_interleaved_RGBA);
  try {
    if (!res || res.code) throw new Error((res && res.message) || 'libheif could not decode the picture');
    const ch = res.channels.find((c) => c.id === L.heif_channel.heif_channel_interleaved);
    if (!ch || !ch.width || !ch.height) throw new Error('libheif could not decode the picture');
    const w = ch.width;
    const h = ch.height;
    const out = new Uint8ClampedArray(w * h * 4);
    if (ch.stride === w * 4) {
      out.set(ch.data.subarray(0, w * h * 4));
    } else {
      for (let y = 0; y < h; y++) out.set(ch.data.subarray(y * ch.stride, y * ch.stride + w * 4), y * w * 4);
    }
    return { w, h, rgba: out, alpha: !!img.has_alpha_channel() };
  } finally {
    if (res && res.image) {
      try { L.heif_image_release(res.image); } catch (e) { /* already gone */ }
    }
    for (const i of images) {
      try { i.free(); } catch (e) { /* already gone */ }
    }
  }
}

self.onmessage = async (ev) => {
  const { id, bytes, max, type, quality } = ev.data;
  try {
    const d = await decode(new Uint8Array(bytes));
    const bmp = await createImageBitmap(new ImageData(d.rgba, d.w, d.h));
    let w = d.w;
    let h = d.h;
    if (max && Math.max(w, h) > max) {
      const s = max / Math.max(w, h);
      w = Math.max(1, Math.round(w * s));
      h = Math.max(1, Math.round(h * s));
    }
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const outType = d.alpha && type === 'image/jpeg' ? 'image/png' : type;   // keep transparency
    const blob = await canvas.convertToBlob({ type: outType, quality });
    self.postMessage({ id, ok: true, blob, w, h, fullW: d.w, fullH: d.h });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err && err.message) || err) });
  }
};
