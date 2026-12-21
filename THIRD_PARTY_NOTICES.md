# Third-party notices

Spinback's own code is under the [MIT licence](LICENSE). It also contains or uses the work below.

## osu!

`src/core/osu/starRating.ts` is a port of the classic osu!mania difficulty calculator from
[ppy/osu](https://github.com/ppy/osu), under the MIT licence:

```text
Copyright (c) 2025 ppy Pty Ltd <contact@ppy.sh>.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The licence covers the code only: the names "osu!" and "ppy" are trademarks of ppy Pty Ltd.

## Libraries in the interface

### Three.js

```text
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### Preact

```text
The MIT License (MIT)

Copyright (c) 2015-present Jason Miller

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Tauri (`@tauri-apps/api`, `@tauri-apps/plugin-dialog`)

```text
MIT License

Copyright (c) 2017 - Present Tauri Apps Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### mmd-parser

Reads MikuMikuDance files (`.pmx`, `.pmd`, `.vmd`) for the PMX characters of the mods. The
parser is used as it is, from npm (`mmd-parser`, MIT licence, © 2016 Takahiro). Its notice is in
`node_modules/mmd-parser/LICENSE`.

## Rust crates

Used unmodified. Source code and licence texts are on [crates.io](https://crates.io), under each name.

- **MIT OR Apache-2.0**: anyhow, base64, bitflags, block-buffer, bumpalo, camino, cargo-platform, cc, cfg-if, cookie, cpufeatures, crc32fast, crossbeam-channel, crossbeam-deque, crossbeam-epoch, crossbeam-utils, crypto-common, deranged, digest, dirs, dirs-sys, displaydoc, dtoa, dyn-clone, either, erased-serde, fdeflate, find-msvc-tools, flate2, form_urlencoded, getrandom, glob, hashbrown, heck, html5ever, http, hybrid-array, ident_case, idna, itoa, json-patch, jsonptr, keyboard-types, libc, lock_api, log, markup5ever, mime, num-conv, once_cell, parking_lot, parking_lot_core, percent-encoding, pkg-config, png, powerfmt, proc-macro2, quote, rayon, rayon-core, regex, regex-automata, regex-syntax, rustc_version, scopeguard, semver, serde, serde-untagged, serde_core, serde_derive, serde_derive_internals, serde_json, serde_repr, serde_spanned, serde_with, serde_with_macros, serialize-to-javascript, serialize-to-javascript-impl, servo_arc, sha2, shlex, siphasher, smallvec, socket2, stable_deref_trait, string_cache, string_cache_codegen, syn, tempfile, tendril, thiserror, thiserror-impl, time, time-core, time-macros, toml, toml_datetime, toml_parser, toml_writer, tray-icon, typeid, typenum, unicode-segmentation, url, version_check, web-time, web_atoms, windows, windows-collections, windows-core, windows-future, windows-implement, windows-interface, windows-link, windows-numerics, windows-result, windows-strings, windows-sys, windows-threading, windows-version
- **MIT**: bytes, cargo_metadata, cfb, darling, darling_core, darling_macro, derive_more, derive_more-impl, dom_query, embed-resource, hidapi, http-range, ico, infer, mio, new_debug_unreachable, phf, phf_codegen, phf_generator, phf_macros, phf_shared, plist, precomputed-hash, quick-xml, rfd, schemars, schemars_derive, simd-adler32, strsim, synstructure, tauri-winres, tokio, urlpattern, vswhom, vswhom-sys, webview2-com, webview2-com-macros, webview2-com-sys, winnow, winreg, zip, zmij
- **Apache-2.0 OR MIT**: autocfg, bit-set, bit-vec, cargo_toml, const-oid, ctor, equivalent, fastrand, fnv, idna_adapter, indexmap, md5, muda, pin-project-lite, rustc-hash, tauri, tauri-build, tauri-codegen, tauri-macros, tauri-plugin, tauri-plugin-dialog, tauri-plugin-fs, tauri-runtime, tauri-runtime-wry, tauri-utils, utf8_iter, utf_types, uuid, window-vibrancy, wry
- **Unicode-3.0**: icu_collections, icu_locale_core, icu_normalizer, icu_normalizer_data, icu_properties, icu_properties_data, icu_provider, litemap, potential_utf, tinystr, writeable, yoke, yoke-derive, zerofrom, zerofrom-derive, zerotrie, zerovec, zerovec-derive
- **Unlicense OR MIT**: aho-corasick, byteorder, memchr, same-file, walkdir, winapi-util
- **MPL-2.0**: cssparser, cssparser-macros, dtoa-short, option-ext, selectors
- **BSD-3-Clause**: alloc-no-stdlib, alloc-stdlib
- **Zlib**: foldhash, zlib-rs
- **MIT OR Apache-2.0 OR Zlib**: raw-window-handle, static_vcruntime
- **Apache-2.0**: tao, zopfli
- **0BSD OR MIT OR Apache-2.0**: adler2
- **BSD-3-Clause AND MIT**: brotli
- **BSD-3-Clause OR MIT**: brotli-decompressor
- **MIT OR BSD-3-Clause**: if-addrs
- **Apache-2.0 AND MIT**: dpi
- **CC0-1.0 OR MIT-0 OR Apache-2.0**: dunce
- **MIT OR Zlib OR Apache-2.0**: miniz_oxide
- **(MIT OR Apache-2.0) AND Unicode-3.0**: unicode-ident
