import { autocompletion, insertCompletionText, CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { EditorState, Transaction, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { expect, test } from "vitest";
import { externalLabels } from "../src/host/suggest";
import { completionSources } from "bananamark-codemirror";
import type { WritingProjects } from "../src/host/writing-projects";
import type { LanguageWorker } from "../src/host/language-worker";
import { dialect, type LabelTarget } from "../src/language/index";
import { projectFixture } from "./fixtures";

function editor(marked: string): EditorView {
  let state = EditorState.create({doc:marked.replace("▮", ""),selection:{anchor:marked.indexOf("▮")},extensions:[dialect.language,autocompletion({override:[(): null => null]})]});
  return {get state(): EditorState { return state; }, dispatch(spec: Transaction | TransactionSpec): void {
    state = spec instanceof Transaction ? spec.state : state.update(spec).state;
  }} as EditorView;
}

function harness(view: EditorView, labels: readonly LabelTarget[] = []): {
  query: () => Promise<(CompletionResult | null)[]>; valid: {project:boolean; scoped:boolean}; reads: () => number;
} {
  let reads = 0;
  const valid = {project:true,scoped:true};
  const project = projectFixture();
  const sources = completionSources({dialect, otherLabels: (): ReturnType<typeof externalLabels> =>
    externalLabels(labels, "chapters/01 Introduction.md")});
  return {valid,reads: (): number => reads, query: async (): Promise<(CompletionResult | null)[]> =>
    Promise.all(sources.map((source: typeof sources[number]): ReturnType<typeof source> =>
      source(new CompletionContext(view.state,view.state.selection.main.head,true,view))))};
}

function apply(view: EditorView, results: (CompletionResult | null)[], label: string): void {
  for (const result of results) {
    const option = result?.options.find((item: {label:string;displayLabel?:string}): boolean => (item.displayLabel ?? item.label) === label);
    if (!result || !option) continue;
    if (typeof option.apply === "function") option.apply(view,option,result.from,result.to ?? view.state.selection.main.head);
    else view.dispatch(insertCompletionText(view.state, option.apply ?? option.label, result.from, result.to ?? view.state.selection.main.head));
    return;
  }
  throw new Error(`Missing native completion ${label}`);
}

test.each([
  [":::th▮", "::: theorem", "::: theorem\n\n:::"],
  ["$\\fr▮$", "\\frac", "$\\frac{}{}$"],
  ["$$\n\\begin{ali▮}\nx\n\\end{ali}\n$$", "\\begin{aligned}", "$$\n\\begin{aligned}\nx\n\\end{aligned}\n$$"],
  ["```ma▮", "math", "```math\n\n```"],
  ["<la▮", "lang", "<lang ></lang>"],
])("delegates native completion and snippets: %s", async (marked: string, label: string, expected: string): Promise<void> => {
  const view = editor(marked), testbed = harness(view);
  apply(view,await testbed.query(),label);
  expect(view.state.doc.toString()).toBe(expected);
  expect(testbed.reads()).toBe(0);
});

test("supplies only other chapters and accepts a current cross-chapter choice", async (): Promise<void> => {
  const view = editor("# Local {.x @local}\n\n@loc▮");
  const testbed = harness(view,[
    {key:"local",name:"local",text:"Local",page:"",path:"chapters/01 Introduction.md",kind:"heading",line:1},
    {key:"localOther",name:"localOther",text:"Other chapter",page:"",path:"chapters/02 Proof.md",kind:"heading",line:1},
  ]);
  const results = await testbed.query();
  const names = results.flatMap((result: CompletionResult | null): string[] => result?.options.map((item: {label:string}): string => item.label) ?? []);
  expect(names).not.toContain("local");
  apply(view,results,"localOther");
  expect(view.state.doc.toString()).toBe("# Local {.x @local}\n\n@localOther");
});

