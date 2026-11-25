import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

/** Carry dependency and embedded-font notices inside the standard three-file distribution. */
export async function bundleNotices(inputs: readonly string[], theme: string): Promise<string> {
  const roots = new Set<string>();
  for (const input of inputs) {
    const match = /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)(?:\/|$)/.exec(resolve(input));
    if (match) roots.add(match[1]);
  }
  const sections: string[] = [await readFile("../LICENSE", "utf8")];
  for (const root of [...roots].sort()) {
    const metadata: {name:string;version:string} = JSON.parse(await readFile(join(root,"package.json"),"utf8"));
    const licenses = (await readdir(root)).filter((name:string):boolean=>/^(?:licen[sc]e|copying|notice)(?:[._-]|$)/i.test(name));
    if (!licenses.length) {
      // boolbase 1.0.0 omits its upstream ISC license file from the npm tarball.
      const fallback = metadata.name === "boolbase" && metadata.version === "1.0.0" ? "boolbase-1.0.0-LICENSE.txt"
        : ["@myriaddreamin/typst.ts", "@myriaddreamin/typst-ts-renderer", "@myriaddreamin/typst-ts-web-compiler"].includes(metadata.name) && metadata.version === "0.7.0" ? "typst-ts-0.7.0-LICENSE.txt" : undefined;
      if (!fallback) throw new Error("Missing bundled license: " + metadata.name);
      sections.push(metadata.name + " " + metadata.version + "\n" + await readFile(join("licenses",fallback),"utf8"));
    }
    for (const name of licenses) sections.push(metadata.name + " " + metadata.version + "\n" + await readFile(join(root,name),"utf8"));
  }
  const assets: {katex:{license:string;stylesheetLicense:string};tikz:{license:string};bananaMark:{license:string}} =
    JSON.parse(await readFile(join(theme,"assets.json"),"utf8"));
  for (const name of [assets.katex.license,assets.katex.stylesheetLicense,assets.tikz.license,assets.bananaMark.license]) {
    sections.push(name + "\n" + await readFile(join(theme,name),"utf8"));
  }
  const resources = "../packages/peerpedia-renderer/resources/typst";
  for (const path of ["cetz/LICENSE", "oxifmt/LICENSE", "oxifmt/LICENSE-APACHE", "oxifmt/LICENSE-MIT", "fonts/NOTICE"]) {
    sections.push("Typst resources: " + path + "\n" + await readFile(join(resources,path),"utf8"));
  }
  const tikzkitFonts = "../packages/peerpedia-renderer/node_modules/@gezhi-io/tikzkit/web/fonts";
  for (const path of (await readdir(tikzkitFonts)).sort()) if (path.endsWith(".txt")) {
    sections.push("TikZKit fonts: " + path + "\n" + await readFile(join(tikzkitFonts,path),"utf8"));
  }
  return "\n/*! Third-party notices\n" + sections.join("\n\n").replaceAll("*/", "* /") + "\n*/\n";
}
