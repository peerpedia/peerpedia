import type { Plugin } from "esbuild";
export interface BrowserDiagrams {
  alias: Record<string, string>;
  define: Record<string, string>;
  plugins: Plugin[];
  inputs: Record<string, string>;
  workers: Record<string, string>;
}
export function browserDiagrams(options?: {
  engines?: readonly ("typst" | "tikzkit")[];
}): Promise<BrowserDiagrams>;
