import { LRUCache } from "lru-cache";
// Optional browser-local JSON cache. Hosts can replace this module with their
// own storage transport using the build configuration's alias map.
const cache = new LRUCache<string, string>({
  max: 128,
  maxSize: 8 * 1024 * 1024,
});
export async function readFile(
  path: string,
  _encoding: string,
): Promise<string> {
  const value = cache.get(path);
  if (value === undefined)
    throw Object.assign(new Error("Diagram cache miss"), { code: "ENOENT" });
  return value;
}
export async function writeFile(path: string, value: string): Promise<void> {
  cache.set(path, value, { size: new TextEncoder().encode(value).byteLength });
}
export async function mkdir(_path: string, _options: unknown): Promise<void> {}
export function join(...parts: string[]): string {
  return parts.join("/").replace(/\/+/g, "/");
}
