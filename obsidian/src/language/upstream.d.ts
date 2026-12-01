declare module "bananamark-codemirror" {
  export function bananamark(options: {
    dialect: ReturnType<typeof import("bananamark").defineDialect>;
    completion: {otherLabels(): import("../host/suggest").ExternalLabel[]};
    lint: {labels: import("../host/suggest").ExternalLabel[]};
  }): import("@codemirror/state").Extension;

  export interface Problem {
    line: number;
    column?: number;
    message: string;
    code?: string;
  }

  export function completionSources(options: {
    dialect: ReturnType<typeof import("bananamark").defineDialect>;
    otherLabels(): { name: string; text: string; page: string }[];
  }): import("@codemirror/autocomplete").CompletionSource[];
  export function checkDocument(source: string, options: {
    dialect: ReturnType<typeof import("bananamark").defineDialect>;
    labels?: readonly { name: string; text: string; page: string }[];
    key?: string;
  }): Problem[];
}

declare module "bananamark/internal/scan.mjs" {
  export function validReferenceName(value: string): boolean;
}

declare module "bananamark/internal/markup.mjs" {
  export function readReference(source: string, from: number, options?: { ignoreEscape: boolean }): { end: number; key?: string } | undefined;
  export function readMarkdownLink(source: string, from: number): { end: number; reference?: string } | undefined;
  export function transformMarkup(source: string, extensions: readonly unknown[], options: {
    indentedCode: boolean;
    resolveReference(key: string, from: number, label?: string): { label: string; node: object };
  }): string;
}

declare module "bananamark/internal/nodes.mjs" {
  export function withNodes<T>(nodes: unknown[], action: () => T): T;
}

declare module "bananamark/internal/switches.mjs" {
  export function withSyntax<T>(options: { tikz: boolean }, action: () => T): T;
}
