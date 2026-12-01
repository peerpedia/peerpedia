import { vi } from "vitest";
vi.mock("obsidian", async (): Promise<object> => import("./host-events"));
