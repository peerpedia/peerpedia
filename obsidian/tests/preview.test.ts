import type { WorkspaceLeaf } from "obsidian";
import { articleLink } from "../src/preview/article";
import { afterEach, expect, test, vi } from "vitest";
import type { RenderRequest, RenderResponse } from "../renderer/protocol";
import type { VaultProjectStore } from "../src/host/vault-store";
import { PreviewView } from "../src/ui/preview-view";
import { toPublicationDocument } from "../src/project/publication";
import type { ProjectSnapshot } from "../src/project/types";
import { editFixture, projectFixture } from "./fixtures";

vi.mock("obsidian", async (): Promise<object> => ({...await import("./host-events"),
  FileView: class {}, MarkdownView: class {}, Modal: class {},
}));
vi.mock("electron", (): {shell: object} => ({shell: {}}));

function harness(): {
  view: PreviewView; select: (project: ProjectSnapshot) => void; status: {setText: ReturnType<typeof vi.fn>};
  pending: {request: RenderRequest; signal: AbortSignal; finish: (response: RenderResponse) => void}[];
} {
  vi.useFakeTimers();
  let project = projectFixture();
  const pending: ReturnType<typeof harness>["pending"] = [];
  const store = {read: async (): Promise<ProjectSnapshot> => project} as unknown as VaultProjectStore;
  const view = new PreviewView({} as WorkspaceLeaf, store, {
    render: (request: RenderRequest, signal: AbortSignal): Promise<RenderResponse> =>
      new Promise((finish: (response: RenderResponse) => void): void => { pending.push({request,signal,finish}); }),
  }, (): string => project.root);
  const status = {setText: vi.fn()};
  Object.assign(view, {root: project.root, status, sourceButton: {disabled:true},
    reader: {show: vi.fn(),clear: vi.fn()}, app: {workspace:{getLeavesOfType: (): [] => []}}});
  return {view, pending, status, select: (next: ProjectSnapshot): void => { project = next; }};
}

afterEach((): void => { vi.useRealTimers(); });

test("native debounce coalesces edits and canceled rendering cannot replace a newer paper", async (): Promise<void> => {
  const {view, pending, select} = harness();
  const paper = projectFixture();
  view.updateBuffers();
  await vi.advanceTimersByTimeAsync(200);
  view.updateBuffers();
  await vi.advanceTimersByTimeAsync(299);
  expect(pending).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(pending[0].request.document).toEqual(toPublicationDocument(paper));
  const changed = editFixture(paper, paper.files[1].path, "Changed paper");
  select(changed);
  view.updateBuffers();
  expect(pending[0].signal.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(300);
  pending[1].finish({...pending[1].request,pages:[]});
  await vi.advanceTimersByTimeAsync(0);
  pending[0].finish({...pending[0].request,pages:[]});
  await vi.advanceTimersByTimeAsync(0);
  expect(view["shown"]?.revision).toBe(changed.revision);
  await view.onClose();
});

test("failures retain the last successful preview; close cancels queued and active work", async (): Promise<void> => {
  const {view, pending, select, status} = harness();
  for (const title of ["bad", "good", "broken"]) {
    const paper = projectFixture();
    paper.files = paper.files.map((file: ProjectSnapshot["files"][number]): ProjectSnapshot["files"][number] =>
      ({...file, digest:title}));
    select(paper);
    view.updateBuffers();
    await vi.advanceTimersByTimeAsync(300);
    const item = pending.at(-1)!;
    item.finish(title === "good" ? {...item.request,pages:[]} : {...item.request,error:{message:title}});
    await vi.advanceTimersByTimeAsync(0);
    if (title === "bad") expect(view["shown"]).toBeUndefined();
  }
  expect(view["shown"]).toBeDefined();
  expect(status.setText).toHaveBeenLastCalledWith(expect.stringContaining("broken · Showing the last successful preview"));
  view.updateBuffers();
  await view.onClose();
  await vi.advanceTimersByTimeAsync(500);
  expect(pending).toHaveLength(3);
  expect(pending.at(-1)?.signal.aborted).toBe(true);
});

test("closing one native preview does not close the shared renderer", async (): Promise<void> => {
  const left = harness(), right = harness();
  left.view.updateBuffers(); right.view.updateBuffers();
  await vi.advanceTimersByTimeAsync(300);
  await left.view.onClose();
  expect(left.pending[0].signal.aborted).toBe(true);
  expect(right.pending[0].signal.aborted).toBe(false);
  right.pending[0].finish({...right.pending[0].request,pages:[]});
  await vi.advanceTimersByTimeAsync(0);
  expect(right.view["shown"]).toBeDefined();
  await right.view.onClose();
});

test("reader accepts only safe links", (): void => {
  expect(articleLink("https://example.invalid/test")).toBe("https://example.invalid/test");
  expect(articleLink("?chapter=intro#eq:main")).toBe("?chapter=intro#eq:main");
  for (const link of ["file:///elsewhere", "obsidian://open", "javascript:void(0)", "//example.invalid/x"]) expect(articleLink(link)).toBeNull();
});
