import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { join, relative } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const prettier = createRequire(import.meta.url)("../../editor/node_modules/prettier") as {
  format(source: string, options: {filepath:string;printWidth:number}): Promise<string>;
};
async function sources(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(dir,{withFileTypes:true})) {
    const path = join(dir,entry.name);
    if (entry.isDirectory()) files.push(...await sources(path));
    else if (/\.(?:[cm]?[jt]s|css|c)$/.test(entry.name)) files.push(path);
  }
  return files;
}
const paths = [...await sources(join(root,"src")),...await sources(join(root,"renderer")),join(root,"styles.css")];
let lines = 0;
for (const path of paths) {
  const source = await readFile(path,"utf8");
  if (source !== await prettier.format(source,{filepath:path,printWidth:80}))
    throw new Error("Run Prettier (80 columns): " + relative(root,path));
  lines += source.split("\n").length - Number(source.endsWith("\n"));
}
// Existing shared adaptations, unchanged by this rewrite. Never move new logic here.
const shared = 30;
console.log(JSON.stringify({files:paths.length,plugin:lines,shared,total:lines+shared,limit:3000}));
if (lines+shared > 3000) process.exitCode = 1;
