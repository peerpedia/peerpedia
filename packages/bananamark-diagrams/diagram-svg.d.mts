import type { DefaultTreeAdapterMap } from "parse5";
export interface Fence {
  kind: string;
  source: string;
  node: DefaultTreeAdapterMap["element"];
}
export function htmlNodes(
  node: DefaultTreeAdapterMap["node"],
): Generator<DefaultTreeAdapterMap["node"]>;
export function nodeText(node: DefaultTreeAdapterMap["node"]): string;
export function attr(
  node: DefaultTreeAdapterMap["element"],
  name: string,
): string;
export function diagramSvg(source: string, prefix: string): string;
export function diagramFences(html: string): {
  tree: DefaultTreeAdapterMap["documentFragment"] | null;
  fences: Fence[];
};
