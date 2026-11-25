# Independent BananaMark diagram plugin

Accepted design: one reusable package, optional Typst/CeTZ and TikZKit entry points; standard BananaMark postprocess/close lifecycle. Preserve full offline rendering, legacy bananamark-tikz, existing outputs, memory bounds and public version 0.1.3. No publication in this task.

1. Move engine runtime, SVG/font handling, resources and cache recipe into packages/bananamark-diagrams. Add independent types and standard plugin factories. Verify with a plain BananaMark processor and provider selection.
2. Move browser asset/worker construction and resource notices to the package. Expose an esbuild integration with selectable engines. Peerpedia composes legacy TikZ and new plugins and keeps paper policy. Verify standalone packed installation, offline browser output and worker selection.
3. Update build dependencies, Docker, CI, artifact fingerprints and documentation. Run package/renderer/editor/Obsidian tests, typechecks and real offline Obsidian acceptance; review the completed change.

Global constraints: explicit types for all added/changed functions and callbacks; no private Peerpedia imports in the package; package must work when packed and installed outside this repository. Do not replace a published release or edit a user's vault.
