import { Buffer } from "buffer";
declare const __DIAGRAM_ASSETS__: string;
/** The browser receives exactly the resources read by the Node renderer at build time. */
export async function loadDiagramAssets(): Promise<Record<string, Uint8Array>> {
  const compressed = Uint8Array.from(Buffer.from(__DIAGRAM_ASSETS__, "base64"));
  const bytes = new Uint8Array(
    await new Response(
      new Blob([compressed])
        .stream()
        .pipeThrough(new DecompressionStream("gzip")),
    ).arrayBuffer(),
  );
  const end = 4 + new DataView(bytes.buffer).getUint32(0, true);
  if (end > bytes.byteLength)
    throw new Error("Invalid diagram resource index.");
  const entries: [string, number][] = JSON.parse(
    new TextDecoder().decode(bytes.subarray(4, end)),
  );
  const files: Record<string, Uint8Array> = Object.create(null) as Record<
    string,
    Uint8Array
  >;
  let offset = end;
  for (const [name, size] of entries) {
    if (
      Object.hasOwn(files, name) ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > bytes.byteLength - offset
    )
      throw new Error("Invalid diagram resource entry.");
    // Copy each asset so long-lived WASM/font references cannot pin the entire archive.
    files[name] = bytes.slice(offset, offset + size);
    offset += size;
  }
  if (offset !== bytes.byteLength)
    throw new Error("Incomplete diagram resource archive.");
  return files;
}
