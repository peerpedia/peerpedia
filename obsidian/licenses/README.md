`boolbase-1.0.0-LICENSE.txt` is the upstream ISC notice, retrieved on 2026-11-24
from https://raw.githubusercontent.com/fb55/boolbase/master/LICENSE.
The npm 1.0.0 tarball declares ISC but omits this file. The bundle builder uses
this notice only for that exact package/version and fails on other missing notices.

`typst-ts-0.7.0-LICENSE.txt` is the Apache-2.0 license from
https://github.com/Myriad-Dreamin/typst.ts/blob/v0.7.0/LICENSE . The pinned npm
compiler/renderer wrapper tarballs omit this license. The bundle notice builder
includes it for those exact versions, plus the vendored CeTZ/oxifmt/font notices
and TikZKit's font license files.
