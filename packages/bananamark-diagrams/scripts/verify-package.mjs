import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile, cp, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const { values } = parseArgs({ options: { output: { type: "string" } } });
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
  assert.ok(
    packed.bundled.includes("@gezhi-io/tikzkit"),
    "The corrected engine graph must travel with the tarball",
  );
  assert.equal(
    packed.files.some(
      /** @param {{path:string}} file @returns {boolean} */ (file) =>
        file.path === ".npmrc",
    ),
    false,
    "Consumer installs must not inherit the source layout configuration",
  );
  await writeFile(
    join(directory, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  // npm run exports the source project's config. Do not leak its nested layout
  // into the supposedly ordinary external consumer.
  const consumerEnvironment = { ...process.env };
  for (const key of Object.keys(consumerEnvironment))
    if (key.toLowerCase().startsWith("npm_config_"))
      delete consumerEnvironment[key];
  assert.equal(
    execFileSync("npm", ["config", "get", "install-strategy"], {
      cwd: directory,
      env: consumerEnvironment,
      encoding: "utf8",
    }).trim(),
    "hoisted",
  );
  execFileSync(
    "npm",
    [
      "install",
      "--ignore-scripts",
      "--no-fund",
      "--no-audit",
      join(directory, packed.filename),
      "esbuild@0.28.2",
    ],
    { cwd: directory, env: consumerEnvironment, stdio: "pipe" },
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
  const packageRequire = createRequire(join(installed, "package.json"));
  const engineRequire = createRequire(
    packageRequire.resolve("@gezhi-io/tikzkit/package.json"),
  );
  const parserRequire = createRequire(engineRequire.resolve("chevrotain"));
  const dependency = parserRequire.resolve("lodash-es/package.json");
  const original = await readFile(dependency, "utf8");
  assert.equal(
    JSON.parse(original).version,
    "4.18.1",
    "Bundled parser must retain its corrected lodash",
  );
  assert.equal(
    JSON.parse(
      await readFile(engineRequire.resolve("katex/package.json"), "utf8"),
    ).version,
    "0.18.4",
    "Bundled engine must retain its corrected KaTeX",
  );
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
    [
      "--test",
      "tests/plugin.test.mjs",
      "tests/browser.test.mjs",
      "tests/svg.test.mjs",
    ],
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
    env: consumerEnvironment,
    stdio: "inherit",
  });
  const peer = JSON.parse(
    await readFile(
      join(directory, "node_modules/bananamark/package.json"),
      "utf8",
    ),
  );
  if (values.output) {
    const output = resolve(values.output);
    await mkdir(output);
    const tarball = await readFile(join(directory, packed.filename));
    const checksum = createHash("sha256").update(tarball).digest("hex");
    await writeFile(join(output, packed.filename), tarball);
    await writeFile(
      join(output, "SHA256SUMS"),
      `${checksum}  ${packed.filename}\n`,
    );
    await writeFile(
      join(output, "verification.json"),
      JSON.stringify(
        {
          name: packed.name,
          version: packed.version,
          sha256: checksum,
          bytes: tarball.byteLength,
          node: process.version,
          bananamark: peer.version,
          consumerOverrides: false,
          consumerLayout: "hoisted",
          installScripts: false,
          tests: "plugin, browser, SVG, notices, dependency cache invalidation",
          audit: "passed --audit-level=high",
          published: false,
        },
        null,
        2,
      ) + "\n",
    );
    console.log("Verified candidate saved to " + output);
  }
  console.log(
    "Packed Node plugins, selected browser build, resource notices and dependency audit passed outside the repository.",
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
