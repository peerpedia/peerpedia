declare module "*/editor/dialect.js" {
  export const dialectOptions: object;
}

declare module "*/peerpedia-theme/scripts/embedded.mjs" {
  export function embeddedTheme(
    directory: string,
  ): Promise<{ inlineCss: string }>;
}

declare module "truncate-utf8-bytes" {
  export default function truncate(source: string, maxBytes: number): string;
}

declare module "*/editor/chapter-title.js" {
  export function inspectChapter(source: string): { title: string };
}
