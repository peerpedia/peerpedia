import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const require = createRequire(import.meta.url);
/** License omitted from the upstream Typst npm tarballs.
 * @param {{name:string,version:string}} metadata @returns {Promise<string|undefined>} */
export async function engineLicense(metadata) {
  if (
    [
      "@myriaddreamin/typst.ts",
      "@myriaddreamin/typst-ts-renderer",
      "@myriaddreamin/typst-ts-web-compiler",
    ].includes(metadata.name) &&
    metadata.version === "0.7.0"
  )
    return readFile(
      new URL("./licenses/typst-ts-0.7.0-LICENSE.txt", import.meta.url),
      "utf8",
    );
  return undefined;
}
/** Notices for bundled resources, in addition to dependencies' package licenses.
 * @param {readonly ('typst'|'tikzkit')[]} engines @returns {Promise<string[]>} */
export async function resourceNotices(engines = ["typst", "tikzkit"]) {
  const sections = [
    await readFile(new URL("./LICENSE", import.meta.url), "utf8"),
  ];
  if (engines.includes("typst")) {
    for (const path of [
      "cetz/LICENSE",
      "oxifmt/LICENSE",
      "oxifmt/LICENSE-APACHE",
      "oxifmt/LICENSE-MIT",
      "fonts/NOTICE",
    ])
      sections.push(
        "Typst resources: " +
          path +
          "\n" +
          (await readFile(
            new URL("./resources/typst/" + path, import.meta.url),
            "utf8",
          )),
      );
  }
  if (engines.includes("tikzkit")) {
    const fonts = join(
      dirname(require.resolve("@gezhi-io/tikzkit/package.json")),
      "web/fonts",
    );
    for (const path of (await readdir(fonts)).sort())
      if (path.endsWith(".txt"))
        sections.push(
          "TikZKit fonts: " +
            path +
            "\n" +
            (await readFile(join(fonts, path), "utf8")),
        );
  }
  return sections;
}
