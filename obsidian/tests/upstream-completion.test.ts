import { CompletionContext, type CompletionResult, type CompletionSource } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { completionSources } from "bananamark-codemirror";
import { expect, test } from "vitest";
import { externalLabels } from "../src/host/suggest";
import type { WritingProjects } from "../src/host/writing-projects";
import type { LanguageWorker } from "../src/host/language-worker";
import { dialect } from "../src/language/index";

const cases = [":::th Title", "::::the", "~~~ma", "```ty", "```ti", ":::th 标题 @key", "$\\fr", "$$\n\\begin{ali", "See @-th", "<la", "# Heading {@own}\n\n@o"];

test.each(cases)("native candidate sources follow BananaMark without category restrictions: %s", async (source: string): Promise<void> => {
  const state = EditorState.create({doc:source,selection:{anchor:source.length},extensions:[dialect.language]});
  const view = {state} as EditorView;
  const wrapped = completionSources({dialect, otherLabels: (): ReturnType<typeof externalLabels> => externalLabels([], "note.md")});
  const original = completionSources({dialect,otherLabels:(): [] => []});
  const collect = async (sources: CompletionSource[]): Promise<unknown[]> => (await Promise.all(sources.map(
    (get: CompletionSource): ReturnType<CompletionSource> => get(new CompletionContext(state,source.length,true,view)))))
    .map((result: CompletionResult | null): unknown => result && {from:result.from,to:result.to,
      options:result.options.map((option: {label:string;type?:string;displayLabel?:string}): unknown =>
        ({label:option.label,type:option.type,displayLabel:option.displayLabel}))});
  expect(await collect(wrapped)).toEqual(await collect(original));
});
