import type { TFile } from "obsidian";
import { expect, test, vi } from "vitest";
import type { RenderPage } from "../renderer/protocol";
import type { ProjectSnapshot } from "../src/project/types";
import { PreviewView } from "../src/ui/preview-view";
import { projectFixture } from "./fixtures";

vi.mock("obsidian", (): Record<string, new () => object> => ({
  ItemView: class {}, FileView: class {}, MarkdownView: class {}, Modal: class {},
}));
vi.mock("electron", (): {shell: object} => ({shell: {}}));

test("manual reading persists through editor notifications; native file loading selects its chapter", async (): Promise<void> => {
  const project = projectFixture();
  const pages: RenderPage[] = [
    {id: "intro", title: "Introduction", html: ""},
    {id: "proof", title: "Proof", html: ""},
  ];
  const reader = {show: vi.fn((_page: RenderPage): void => {}), scroll: vi.fn((_id: string | null): boolean => true)};
  const file = {path: "paper/chapters/01 Introduction.md"} as TFile;
  const view: PreviewView = Object.assign(Object.create(PreviewView.prototype), {
    file, root: project.root, project, disk: project, reader, shown: {revision: project.revision, pages}, chapters: {},
    paperRoot: (): string => project.root,
    app: {workspace: {getLeavesOfType: (): [] => []}}, renderLater: vi.fn(),
  });
  await view.onLoadFile(file);
  expect(reader.show).toHaveBeenLastCalledWith(pages[0]);
  view["openLink"]("?chapter=proof#theorem");
  view.updateBuffers();
  expect(reader.show).toHaveBeenLastCalledWith(pages[1]);
  expect(reader.scroll).toHaveBeenLastCalledWith("theorem");
  await view.onLoadFile(file);
  expect(reader.show).toHaveBeenLastCalledWith(pages[0]);
});
