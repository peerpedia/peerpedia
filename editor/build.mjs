import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { cp } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const themePackage = fileURLToPath(
  import.meta.resolve("@peerpedia/theme/package.json"),
);
execFileSync("npm", ["run", "build"], {
  cwd: dirname(themePackage),
  stdio: "inherit",
});
const themeStylesheet = fileURLToPath(
  import.meta.resolve("@peerpedia/theme/style.css"),
);
// Keep the TikZ font URLs already stored in published reading copies.
const destination = new URL("../static/vendor/bananamark/", import.meta.url);
await cp(dirname(themeStylesheet), destination, { recursive: true });

// Use the shared renderer's build tools without bundling the offline diagram engines.
const renderer = new URL("../packages/peerpedia-renderer/", import.meta.url);
const { build } = createRequire(new URL("package.json", renderer))("esbuild");
await build({
  entryPoints: [
    fileURLToPath(new URL("browser/preview.ts", renderer)),
    "online.ts",
  ],
  entryNames: "[name]",
  outdir: fileURLToPath(destination),
  target: "es2022",
  bundle: true,
  minify: true,
  legalComments: "eof",
});
