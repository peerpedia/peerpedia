# Offline diagram engines (0.1.3)

Accepted scope: add `typst` (complete snippet), `cetz` (canvas drawing body), and
`tikzkit` (explicit lightweight TikZ) fences. Keep `tikz` unchanged. Website and
Obsidian use the same compiler, SVG normalization, resource limits and errors.
No network/font/package downloads at rendering time; no version changes.

Implementation sequence:
1. Pin engines and vendor CeTZ 0.4.2, oxifmt 1.0.0 and New Computer Modern fonts.
2. Add a shared lazy worker compiler with bounded caches, timeouts, idle disposal;
   embed identical resources into the browser worker. Keep engines separate so
   TikZKit does not initialize Typst or TeX.
3. Recognize rendered BananaMark fences, normalize safe SVG, preserve local fonts,
   namespace IDs and apply existing per-paper/per-diagram limits to all engines.
4. Add completion entries, English usage/Help examples and third-party notices.
5. Test both hosts offline, compiler errors/recovery, mixed fences, resource access,
   cache/worker reuse, visual output; measure bundle and cold/warm times.
6. Fresh final code review and resolve findings. Report measured limitations.

Do not substitute engines silently. TikZKit diagnostics are actionable errors;
unsupported TeX stays available through `tikz`. Typst packages are deliberately
restricted to the shipped versions. Assets and engine recipe key cached SVG.
