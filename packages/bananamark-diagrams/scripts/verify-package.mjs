import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, cp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = await mkdtemp(join(tmpdir(), "bananamark-diagrams-package-"));
try {
  const packed = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--pack-destination", directory], {
      cwd: root,
      encoding: "utf8",
    }),
  )[0];
  assert.ok(
    packed.files.some(
      /** @param {{path:string}} file @returns {boolean} */ (file) =>
        file.path === "npm-shrinkwrap.json",
    ),
  );
  await writeFile(
    join(directory, "package.json"),
    JSON.stringify({
      private: true,
      type: "module",
      overrides: {
        "markdown-it": "15.0.3",
        "lodash-es": "4.18.1",
        katex: "0.18.4",
      },
    }),
  );
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-fund",
      "--no-audit",
      join(directory, packed.filename),
      "bananamark@0.1.0",
      "esbuild@0.28.2",
    ],
    { cwd: directory, stdio: "pipe" },
  );
  const installed = join(
    directory,
    "node_modules/@peerpedia/bananamark-diagrams",
  );
  // The published recipe must survive npm's handling of lockfiles, without repo paths.
  assert.equal(
    await readFile(join(installed, "npm-shrinkwrap.json"), "utf8"),
    await readFile(join(root, "npm-shrinkwrap.json"), "utf8"),
  );
  /** @returns {string} */
  function fingerprint() {
    const module = pathToFileURL(join(installed, "diagram-recipe.mjs")).href;
    return execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import {diagramRecipe} from ${JSON.stringify(module)}; console.log(await diagramRecipe());`,
      ],
      { cwd: directory, encoding: "utf8" },
    );
  }
  const dependency = join(directory, "node_modules/lodash-es/package.json");
  const original = await readFile(dependency, "utf8");
  const before = fingerprint();
  try {
    await writeFile(
      dependency,
      JSON.stringify({
        ...JSON.parse(original),
        version: "4.18.1-verification",
      }),
    );
    assert.notEqual(
      fingerprint(),
      before,
      "Effective transitive dependency changes must invalidate SVG caches",
    );
  } finally {
    await writeFile(dependency, original);
  }
  await cp(join(root, "tests"), join(directory, "tests"), { recursive: true });
  execFileSync(
    process.execPath,
    ["--test", "tests/plugin.test.mjs", "tests/browser.test.mjs"],
    { cwd: directory, stdio: "inherit" },
  );
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import {resourceNotices} from "@peerpedia/bananamark-diagrams/notices"; if ((await resourceNotices()).length < 7) throw new Error("Missing resource notices");',
    ],
    { cwd: directory, stdio: "inherit" },
  );
  execFileSync("npm", ["audit", "--audit-level=high"], {
    cwd: directory,
    stdio: "inherit",
  });
  console.log(
    "Packed Node plugins, selected browser build, resource notices and dependency audit passed outside the repository.",
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
