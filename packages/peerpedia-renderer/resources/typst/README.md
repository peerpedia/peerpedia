# Bundled Typst resources

- CeTZ 0.4.2: https://packages.typst.org/preview/cetz-0.4.2.tar.gz (LGPL-3.0-or-later)
- oxifmt 1.0.0: https://packages.typst.org/preview/oxifmt-1.0.0.tar.gz (MIT / Apache-2.0)
- `fonts/text.otf`: NewCM10-Regular.otf
- `fonts/math.otf`: NewCMMath-Book.otf
- Fonts: https://github.com/typst/typst-assets/tree/main/files/fonts
  Their upstream NOTICE is included verbatim; only the two listed fonts ship.

Package source, package WASM and licenses are unmodified. CeTZ 0.4.2 is pinned
for the Typst engine in typst.ts 0.7.0; newer CeTZ requires a newer compiler.
The npm lock pins the compiler and renderer WASM. Runtime file access is limited
to mapped package files and the current snippet. No package or font downloads.
