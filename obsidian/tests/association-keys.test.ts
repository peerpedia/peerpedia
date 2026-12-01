import { expect, test, vi } from "vitest";
import type { App, PluginManifest } from "obsidian";
import PeerpediaPlugin from "../src/main";
import type { Link } from "../src/remote/session";

vi.mock("obsidian", (): object => ({Plugin:class {}, Modal:class {}, FileView:class {}}));
vi.mock("electron", (): object => ({shell:{}}));

test("ordinary folder names do not inherit associations and __proto__ survives saved settings", async (): Promise<void> => {
  const plugin = new PeerpediaPlugin({} as App,{} as PluginManifest);
  const internal = plugin as unknown as {links:Record<string,Link>;saveSettings():Promise<void>};
  expect(internal.links["constructor"]).toBeUndefined();
  const link:Link = {origin:"https://example.invalid",paperId:"paper",acceptedId:"base"};
  internal.links["__proto__"] = link;
  let saved:unknown;
  plugin.saveData = async (data:unknown):Promise<void> => {saved = JSON.parse(JSON.stringify(data));};
  await internal.saveSettings();
  expect(saved).toMatchObject({links:JSON.parse('{"__proto__":{"origin":"https://example.invalid","paperId":"paper","acceptedId":"base"}}')});
});
