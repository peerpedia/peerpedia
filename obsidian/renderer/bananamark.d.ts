declare module "bananamark" {
  export type SyntaxNodeRef = import("@lezer/common").SyntaxNodeRef;

  export class BananamarkError extends Error { line?: number; column?: number; reason?: string }
  export interface BookLabel { name: string; kind: string; line: number; page: string; text: string }
  export function createBook(options: {dialect: ReturnType<typeof defineDialect>; numbering: object}): {
    add(source: string, options: {key: string; file: string}): unknown;
    labels(): BookLabel[];
  };

  export function defineDialect(options: object): {
    language: import("@codemirror/language").LanguageSupport;
    environments: Readonly<Record<string, unknown>>;
    dataBlocks: Readonly<Record<string, unknown>>;
    bibliography: boolean;
    tikz: boolean;
  };
}
