import { VaultProjectStore as FixtureStore } from "./vault";
import { LanguageWorker } from "../src/host/language-worker";
import { tmpdir } from "node:os";
import type { App, Command, Editor, MarkdownFileInfo, PluginManifest, WorkspaceLeaf } from "obsidian";
import { expect, test, vi } from "vitest";

import { Secrets } from "./fixtures/secrets";
import { ConnectionModal } from "../src/ui/connection-modal";
import type { AccountIdentity, HttpResponse, Transport } from "../src/remote/types";
import { NodeTransport } from "../src/remote/transport";
import PeerpediaPlugin from "../src/main";
import { FileSystemAdapter, Modal, MarkdownView } from "obsidian";

vi.mock("electron", (): object => ({shell:{}}));
vi.mock("obsidian", async (): Promise<object> => {
  class Element {
    children: Element[] = []; text = ""; value = ""; isConnected = true; tag = ""; onclick?: () => void;
    addClass(_name: string): void {}
    setAttribute(_key: string, _value: string): void {}
    empty(): void { this.children = []; this.text = ""; }
    setText(text: string): void { this.empty(); this.text = text; }
    createEl(tag: string, options: {text?:string;value?:string} = {}): Element {
      const node = Object.assign(new Element(), {tag,text:options.text ?? "",value:options.value ?? ""});
      this.children.push(node); return node;
    }
    createDiv(options: {text?:string} = {}): Element { return this.createEl("div", options); }
    createSpan(options: {text?:string} = {}): Element { return this.createEl("span", options); }
  }
  class Host {
    constructor(readonly app?: App) {}
    title = ""; modalEl = new Element(); contentEl = new Element();
    setTitle(title: string): void { this.title = title; }
    open(): void { this.contentEl.isConnected = true; }
    close(): void { this.contentEl.isConnected = false; }
  }
  return {...await import("./host-events"),Plugin:Host, Modal:Host, ItemView:Host, FileView:Host, TextFileView:Host, EditorSuggest:Host,
    SecretComponent: class {
      constructor(_app: App, _container: HTMLElement) {}
      setValue(_value: string): this { return this; }
      onChange(callback: (id: string | null) => void): this { callback("fixture"); return this; }
    }, PluginSettingTab:Host, Notice:Host, FuzzySuggestModal:class { open(): void {} }, setIcon:vi.fn(), TFile:class {}, FileSystemAdapter:class {}, MarkdownView:class {}};
});

test("enabling, opening a chapter, editing and its preview command never request an account", async (): Promise<void> => {
  vi.stubGlobal("__PEERPEDIA_LANGUAGE_WORKER__", "");
  vi.stubGlobal("__PEERPEDIA_RENDERER_WORKER__", "");
  vi.stubGlobal("window", {});
  const request = vi.spyOn(NodeTransport.prototype, "request").mockRejectedValue(new Error("unexpected network request"));
  const events = new Map<string, (...args: unknown[]) => void>();
  const on = (name:string, callback:(...args:unknown[]) => void): void => { events.set(name, callback); };
  const commands = new Map<string, Command>();
  const view = Object.assign(Object.create(MarkdownView.prototype), {file:{path:"paper.md",parent:{isRoot:():boolean => true}},editor:{},leaf:{}});
  const setViewState = vi.fn();
  let saved: Record<string,unknown> = {};
  const app = {vault:{configDir:".obsidian", adapter:Object.assign(Object.create(FileSystemAdapter.prototype), {
    getBasePath:():string => tmpdir(), exists:async ():Promise<boolean> => true}), on},
    workspace:{on,getLeavesOfType:():WorkspaceLeaf[] => [], createLeafBySplit:():object => ({setViewState,setGroupMember:vi.fn()}),
      revealLeaf:vi.fn(), setActiveLeaf:vi.fn(), onLayoutReady:vi.fn(), getActiveFile:(): object => view.file,
      getActiveViewOfType:(): object => view},};
  Object.assign(app.vault,{getFileByPath: (): object => view.file, getAbstractFileByPath:(): object => view.file});
  const read = vi.spyOn(NativeStore.prototype,"read").mockResolvedValue({...project,root:"",config:{...project.config,chapters:undefined}});
  const plugin = new PeerpediaPlugin(app as unknown as App, {id:"peerpedia"} as PluginManifest);
  Object.assign(plugin, {app,manifest:{id:"peerpedia"},loadData:async ():Promise<object> => saved,
    saveData:async (data:Record<string,unknown>):Promise<void> => { saved = data; },
    registerEvent:vi.fn(),registerDomEvent:vi.fn(),registerView:vi.fn(),addRibbonIcon:vi.fn(),registerEditorExtension:vi.fn(),
    register:vi.fn(),registerEditorSuggest:vi.fn(),addSettingTab:vi.fn(),
    addCommand:(command:Command):void => { commands.set(command.id,command); }});
  try {
    await plugin.onload();
    events.get("editor-change")!({}, {file:view.file});
    commands.get("preview-paper")!.callback!();
    await vi.waitFor((): void => {expect(setViewState).toHaveBeenCalledWith(expect.objectContaining({type:"peerpedia-paper-preview"}));});
    expect(request).not.toHaveBeenCalled();
    for (const id of ["connect-account", "create-paper", "import-paper", "manage-paper", "open-references", "submit-paper", "remote-versions", "recover-paper"])
      expect(commands.has(id)).toBe(true);
    expect(plugin.registerView).not.toHaveBeenCalledWith("peerpedia-project", expect.anything());
    const identity = {origin:"https://peerpedia.dev",username:"writer",secret:"fixture"};
    await plugin.updateConnection(identity);
    expect(saved).toEqual({connection:identity});
    await plugin.updateConnection(null);
    expect(saved).toEqual({connection:null});
  } finally {
    read.mockRestore();
    request.mockRestore();
    vi.unstubAllGlobals();
  }
});

interface TestElement {
  tag: string; text?: string; type?: string; value: string; disabled: boolean; onclick?: () => void;
  createEl: (tag: string, options: {text?:string; type?:string}) => TestElement;
}

function openModal(identity: AccountIdentity | null, store: Secrets, transport: Transport,
  save: (active: AccountIdentity | null) => Promise<void>): (name: string) => TestElement {
  const elements: TestElement[] = [];
  const createEl = (tag:string, options:{text?:string;type?:string}):TestElement => {
    const element = {tag,...options,value:"",disabled:false,createEl,addClass:vi.fn(),empty:vi.fn(),setText:(text:string):void => { element.text = text; },
      setAttribute:(key:string,value:string):void => { if (key === "type") element.type = value; },
      createSpan:(opts:{text?:string}):TestElement => createEl("span",opts),
      createDiv:(opts: {text?:string;type?:string} = {}): TestElement => createEl("div",opts)};
    elements.push(element);
    return element;
  };
  const modal = new ConnectionModal({secretStorage: store} as unknown as App,identity,transport,save);
  Object.assign(modal,{setTitle:vi.fn(),contentEl:{isConnected:true,empty:():void => { elements.length = 0; },createEl,createDiv:(opts: {text?:string;type?:string} = {}): TestElement => createEl("div",opts)}});
  modal.onOpen();
  return (name:string):TestElement => {
    const element = elements.find((item:TestElement):boolean => item.type === name || item.text?.includes(name) === true);
    if (!element) throw new Error("Missing control " + name);
    return element;
  };
}

test("disconnect only unlinks the account and preserves the user-managed native secret", async (): Promise<void> => {
  const identity = {origin:"https://one.invalid", username:"writer", secret:"fixture"};
  const store = new Secrets();
  store.setSecret(identity.secret, "saved-token");
  let active: AccountIdentity | null = identity;
  const transport: Transport = {request: vi.fn()};
  const control = openModal(identity, store, transport, async (value: AccountIdentity | null): Promise<void> => { active = value; });
  control("Disconnect").onclick!();
  await vi.waitFor((): void => { expect(active).toBeNull(); });
  expect(store.getSecret(identity.secret)).toBe("saved-token");
  expect(transport.request).not.toHaveBeenCalled();
});

test("settings failure leaves the native secret and previous account unchanged", async (): Promise<void> => {
  const store = new Secrets();
  store.setSecret("fixture", "temporary-token");
  const transport: Transport = {request: vi.fn(async (): Promise<HttpResponse> => ({status:200,headers:{},body:Buffer.from(JSON.stringify({
    username:"first",scopes:["propose"],expires_at:"2099-01-01T00:00:00Z",agreement:{url:"/a/",accepted:false,version:"1"},
  }))}))};
  const control = openModal(null, store, transport, async (): Promise<void> => { throw new Error("settings unavailable"); });
  control("Connect and verify account").onclick!();
  await vi.waitFor((): void => { expect(control("The operation could not be completed.").tag).toBe("p"); });
  expect(store.getSecret("fixture")).toBe("temporary-token");
  expect((): TestElement => control("Permissions:")).toThrow(/Missing control/);
});

import * as remoteController from "../src/remote/controller";
import { PaperActions } from "../src/ui/paper-actions";
import type { VaultProjectStore } from "./vault";
import type { SubmissionController } from "../src/remote/controller";

interface DialogNode { text: string; tag: string; children: DialogNode[]; onclick?: () => void }
function dialogNodes(node: DialogNode): DialogNode[] {
  return [node, ...node.children.flatMap((child: DialogNode): DialogNode[] => dialogNodes(child))];
}

test("recovery commands expose pending requests even when the manuscript cannot be parsed", async (): Promise<void> => {
  const store = {refresh:vi.fn(), readBindingVersion:vi.fn().mockResolvedValue({pendingSubmission:true}),
    recovery:vi.fn().mockResolvedValue([]), read:vi.fn().mockRejectedValue(new Error("invalid paper.json"))};
  const actions = new PaperActions({} as App, store as unknown as VaultProjectStore, vi.fn(),
    {request:vi.fn()}, {} as LanguageWorker, {} as SubmissionController);
  const opened = vi.spyOn(Modal.prototype, "open");
  try {
    await actions.run("paper", "recovery");
    const modal = opened.mock.instances[0] as Modal;
    const texts = dialogNodes(modal.contentEl as unknown as DialogNode).map((node: DialogNode): string => node.text);
    expect(texts).toContain("Resume submission");
    expect(store.read).not.toHaveBeenCalled();
  } finally { opened.mockRestore(); }
});

test("opening versions is local until the explicit remote check", async (): Promise<void> => {
  const request = vi.fn().mockRejectedValue(new Error("offline"));
  const store = {refresh:vi.fn(), readBindingVersion:vi.fn().mockResolvedValue({binding:bindingFixture,digest:"current"}),
    read:vi.fn().mockResolvedValue(project)};
  const actions = new PaperActions({} as App, store as unknown as VaultProjectStore, vi.fn(),
    {request}, {} as LanguageWorker, {} as SubmissionController);
  const opened = vi.spyOn(Modal.prototype, "open");
  try {
    await actions.run("paper", "versions");
    const modal = opened.mock.instances[0] as Modal;
    expect(request).not.toHaveBeenCalled();
    const nodes = dialogNodes(modal.contentEl as unknown as DialogNode);
    expect(nodes.some((node: DialogNode): boolean => node.text === "Compare accepted version")).toBe(true);
    expect(nodes.some((node: DialogNode): boolean => node.text === "Compare open proposal")).toBe(true);
    nodes.find((node: DialogNode): boolean => node.text === "Check remote version")!.onclick!();
    await vi.waitFor((): void => { expect(request).toHaveBeenCalled(); });
  } finally { opened.mockRestore(); }
});

import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Vault } from "obsidian";
import { VaultProjectStore as NativeStore } from "../src/host/vault-store";
import { account,binding as bindingFixture,details,project,root,snapshot } from "./fixtures/publishing";
import { importChanges } from "../src/remote/import";
import { prepareSubmission } from "../src/remote/submit";
import { SubmitModal } from "../src/ui/submit-modal";

test("the pending dialog offers an explicit replay of the intact original request", async (): Promise<void> => {
  const temporary = await mkdtemp(join(tmpdir(), "peerpedia-retry-ui-"));
  try {
    const store = new FixtureStore(temporary, {} as Pick<Vault, "on" | "offref">);
    await store.create(root, importChanges(snapshot));
    const request = prepareSubmission(project, null, account, "publish", details);
    await store.submissions.persistRequest(root, request);
    const retry = vi.fn().mockResolvedValue(snapshot);
    const modal = new SubmitModal({} as App, root, store, {retry} as unknown as SubmissionController);
    modal.onOpen();
    const button = (label: string): DialogNode | undefined => dialogNodes(modal.contentEl as unknown as DialogNode)
      .find((node: DialogNode): boolean => node.text === label);
    await vi.waitFor((): void => { expect(button("Retry saved submission")).toBeDefined(); });
    expect(button("Finish from saved receipt")).toBeUndefined();
    expect(retry).not.toHaveBeenCalled();
    button("Retry saved submission")!.onclick!();
    await vi.waitFor((): void => { expect(retry).toHaveBeenCalledExactlyOnceWith(root, request); });
    modal.onClose();
  } finally { await rm(temporary, {recursive: true, force: true}); }
});

test("native recovery folder remains accessible when remote binding metadata is damaged", async (): Promise<void> => {
  const store = {refresh:vi.fn(), readBindingVersion:vi.fn().mockRejectedValue(new Error("Damaged binding")),
    recovery:vi.fn().mockResolvedValue([{transactionId:"saved",message:"Saved draft",paths:["paper.md"]}])};
  const actions = new PaperActions({} as App, store as unknown as VaultProjectStore, vi.fn(),
    {request:vi.fn()}, {} as LanguageWorker, {} as SubmissionController);
  const opened = vi.spyOn(Modal.prototype, "open");
  try {
    await actions.run("paper", "recovery");
    const modal = opened.mock.instances[0] as Modal;
    const nodes = dialogNodes(modal.contentEl as unknown as DialogNode);
    expect(nodes.some((node: DialogNode): boolean => node.text === "Open saved recovery files" && node.tag === "button")).toBe(true);
  } finally { opened.mockRestore(); }
});


test("remote check distinguishes the local accepted base from a newer unmerged accepted head", async (): Promise<void> => {
  const version = {binding:bindingFixture,digest:"current",pendingSubmission:false,pendingWrite:false};
  const checked = vi.spyOn(remoteController, "checkRemote").mockResolvedValue({
    current:{...snapshot,publicId:"remote-v2",hash:"f".repeat(64)},activePr:null});
  const store = {refresh:vi.fn(), readBindingVersion:vi.fn().mockResolvedValue(version), read:vi.fn().mockResolvedValue(project)};
  const actions = new PaperActions({} as App, store as unknown as VaultProjectStore, vi.fn(),
    {request:vi.fn()}, {} as LanguageWorker, {} as SubmissionController);
  const opened = vi.spyOn(Modal.prototype, "open");
  try {
    await actions.run("paper", "versions");
    const modal = opened.mock.instances[0] as Modal;
    dialogNodes(modal.contentEl as unknown as DialogNode).find((node: DialogNode): boolean => node.text === "Check remote version")!.onclick!();
    await vi.waitFor((): void => {
      const text = dialogNodes(modal.contentEl as unknown as DialogNode).map((node: DialogNode): string => node.text);
      expect(text).toContain("Local accepted base: " + (bindingFixture.acceptedBase.publicId ?? bindingFixture.acceptedBase.hash));
      expect(text.some((value:string):boolean=>value.includes("Last checked accepted version: remote-v2"))).toBe(true);
    });
  } finally { checked.mockRestore(); opened.mockRestore(); }
});

test("recovery can choose another folder even when the current paper has no pending operations", async (): Promise<void> => {
  const store = {refresh:vi.fn(), readBindingVersion:vi.fn().mockResolvedValue({}), recovery:vi.fn().mockResolvedValue([])};
  const actions = new PaperActions({} as App, store as unknown as VaultProjectStore, vi.fn(),
    {request:vi.fn()}, {} as LanguageWorker, {} as SubmissionController);
  const opened = vi.spyOn(Modal.prototype, "open");
  const choose = vi.spyOn(actions, "chooseRecoveryFolder").mockImplementation((): void => {});
  try {
    await actions.run("paper-a", "recovery");
    const modal = opened.mock.instances[0] as Modal;
    const other = dialogNodes(modal.contentEl as unknown as DialogNode).find((node: DialogNode): boolean => node.text === "Choose another paper folder");
    expect(other).toBeDefined(); other!.onclick!();
    expect(choose).toHaveBeenCalledOnce();
  } finally { opened.mockRestore(); choose.mockRestore(); }
});


test("closed account verification cannot save or close a later modal opening", async (): Promise<void> => {
  const secrets = new Secrets();
  secrets.setSecret("fixture", "temporary-token");
  let finish!: (response: HttpResponse) => void;
  const transport: Transport = {request: vi.fn((): Promise<HttpResponse> => new Promise((resolve: (response: HttpResponse) => void): void => { finish = resolve; }))};
  const save = vi.fn(async (): Promise<void> => {});
  const modal = new ConnectionModal({secretStorage: secrets} as unknown as App, null, transport, save);
  const close = vi.spyOn(modal, "close");
  modal.onOpen();
  dialogNodes(modal.contentEl as unknown as DialogNode).find((node: DialogNode): boolean => node.text === "Connect and verify account")!.onclick!();
  await vi.waitFor((): void => { expect(transport.request).toHaveBeenCalledOnce(); });
  modal.onClose();
  modal.onOpen();
  finish({status: 200, headers: {}, body: Buffer.from(JSON.stringify({username: "writer", scopes: ["publish"],
    expires_at: "2099-01-01T00:00:00Z", agreement: {url: "/agreement/", accepted: true, version: "1"}}))});
  await vi.waitFor((): void => { expect(modal.contentEl.inert).toBe(false); });
  expect(save).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});
