# libheif (HEIC decoding)

`libheif.js` and `libheif.wasm` are unmodified files from the
[libheif-js](https://github.com/catdad-experiments/libheif-js) npm package, version 1.23.7
(`libheif-wasm/` folder). They are an Emscripten build of
[libheif](https://github.com/strukturag/libheif) by struktur AG, which includes the
[libde265](https://github.com/strukturag/libde265) HEVC decoder.

libheif and libde265 are licensed under the GNU Lesser General Public License, version 3
(see `COPYING`). This license applies to these two files only; the rest of Filmstrip Viewer
is MIT-licensed.

Filmstrip Viewer only loads these files in its background reader to turn HEIC photos into
pictures Chrome can show. You can replace them with your own build of libheif-js: keep the
same two file names.

SHA-256 of the files as shipped:

```
ec22b8b60ac056c354d476168e5e27e8f7db92250a0b6f607a96e52ff11db926  libheif.js
9bf5bc3831018db9c8a44772afe4bdd4580d958564284178de141985606e3ede  libheif.wasm
```
