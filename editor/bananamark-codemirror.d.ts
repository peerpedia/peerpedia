// The upstream package publishes JavaScript only.
declare module "bananamark-codemirror" {
  import type { CompletionSource } from "@codemirror/autocomplete";
  import type {
    LanguageSupport,
    syntaxHighlighting,
  } from "@codemirror/language";

  export type Label = { name: string; text: string; page: string };
  export const highlightClasses: Parameters<typeof syntaxHighlighting>[0];
  export function bananamarkLanguage(options: {
    wikiLinks: boolean;
  }): LanguageSupport;
  export function completionSources(options: {
    wikiLinks: boolean;
    bibliography: boolean;
    tikz: boolean;
    otherLabels(): Label[];
  }): CompletionSource[];
}
