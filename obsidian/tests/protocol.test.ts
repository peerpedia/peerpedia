import { expect, test } from "vitest";
import { PeerpediaApi, HttpStatusError } from "../src/remote/api";
import { TransportError } from "../src/remote/transport";
import type { HttpResponse, Transport } from "../src/remote/types";
import { ProtocolError, verifySnapshot } from "../src/remote/verify";
import v1 from "../../tests/fixtures/publication-protocol/v1.json";
import v2 from "../../tests/fixtures/publication-protocol/v2.json";
import v3 from "../../tests/fixtures/publication-protocol/v3.json";
import { rehash, type Receipt } from "./fixtures/publishing";
import { singleFile } from "./fixtures/versions";
import v4 from "../../tests/fixtures/publication-protocol/v4.json";

const origin = "https://fixture.example";
const paper = v4.manifest.paper_id;
const submission = v4.manifest.submission_id;
const current = {paper_id: paper, paper_identifier: v4.paper_identifier, current: v4};

function json(value: unknown): HttpResponse {
  return {status: 200, headers: {}, body: Buffer.from(JSON.stringify(value))};
}

class Responses implements Transport {
  readonly routes: string[] = [];
  readonly authorization: (string | undefined)[] = [];
  constructor(private readonly responses: (HttpResponse | Error)[]) {}
  async request(site: string, route: string, method: "GET" | "POST", headers: Readonly<Record<string, string>>,
    body: Uint8Array | null): Promise<HttpResponse> {
    expect([site, method, body]).toEqual([origin, "GET", null]);
    this.routes.push(route);
    this.authorization.push(headers.Authorization);
    const next = this.responses.shift();
    if (!next) throw new Error("Unexpected extra request");
    if (next instanceof Error) throw next;
    return next;
  }
}

test("preserves current protocol source and rejects retired protocol versions", (): void => {
  const verified = verifySnapshot(v4);
  expect(verified).toMatchObject({paperId: paper, submissionId: v4.manifest.submission_id, hash: v4.hash,
    document: {markdown: v4.markdown, chapters: v4.chapters, bibliography: v4.bibliography, license: "CC-BY-4.0"}});
  for (const raw of [v1, v2, v3]) expect((): unknown => verifySnapshot(raw)).toThrow(ProtocolError);
  expect(verifySnapshot({...v4, status: "superseded"}).status).toBe("superseded");
});

test("validates current response fields while treating the selected server as the version authority", (): void => {
  for (const patch of [
    {bibliography: null}, {chapters: [{id: 5, title: "bad", markdown: "text"}]}, {markdown: 42},
    {snapshot_identifier: "240229.0123456789ab"}, {snapshot_identifier: ""}, {status: "unknown"},
    {manifest: {...v4.manifest, format: "peerpedia-submission-v5"}},
    {manifest: {...v4.manifest, paper_id: "bad"}}, {manifest: {...v4.manifest, base_hash: "bad"}},
  ]) expect((): unknown => verifySnapshot({...v4, ...patch})).toThrow(ProtocolError);
  const changed = {...v4, manifest: {...v4.manifest, abstract: "Server supplied metadata"}};
  expect(verifySnapshot(changed).document.abstract).toBe("Server supplied metadata");
  const decoded = verifySnapshot(v4);
  expect(decoded.document.chapters).not.toBe(v4.chapters);
});

test("resolves accepted paper and exact snapshot endpoints by UUID and public ID", async (): Promise<void> => {
  const transport = new Responses([json(current), json(current), json(v4), json(v4)]);
  const api = new PeerpediaApi(origin, transport);
  expect(transport.routes).toEqual([]);
  for (const id of [paper, v4.paper_identifier]) expect((await api.current(id)).paperId).toBe(paper);
  for (const id of [submission, v4.snapshot_identifier]) expect((await api.proposalSnapshot(id)).snapshot.submissionId).toBe(submission);
  expect(transport.routes).toEqual([`/api/v1/papers/${paper}/`, `/api/v1/papers/${v4.paper_identifier}/`,
    `/api/v1/submissions/${submission}/`, `/api/v1/submissions/${v4.snapshot_identifier}/`]);
  expect(transport.authorization).toEqual([undefined, undefined, undefined, undefined]);
});

test("rejects a different resolved identity, mismatched wrapper and nonaccepted current", async (): Promise<void> => {
  const transport = new Responses([json(current), json(current), json({...current, paper_id: submission}),
    json({...current, current: {...v4, paper_identifier: v4.snapshot_identifier}}),
    json({...current, current: {...v4, status: "pending"}}), json(v4), json(v4)]);
  const api = new PeerpediaApi(origin, transport);
  for (const target of [submission, v4.snapshot_identifier, v4.paper_identifier, paper, paper])
    await expect(api.current(target)).rejects.toThrow(ProtocolError);
  for (const target of [paper, v4.paper_identifier]) await expect(api.proposalSnapshot(target)).rejects.toThrow(ProtocolError);
  await expect(api.proposalSnapshot("../me")).rejects.toThrow();
  expect(transport.routes).toHaveLength(7);
});

test("projects only PR head fields and follows numeric forward offsets on the same paper", async (): Promise<void> => {
  const head = {id: submission, head_id: submission, head_hash: v4.hash, contributor: "author", status: "pending",
    explanation: "not needed for sync", url: "/ignored/"};
  const page = {paper_id: paper, prs: [head], next: 100};
  const api = (responses: unknown[]): PeerpediaApi => new PeerpediaApi(origin, new Responses(responses.map(json)));
  const transport = new Responses([json(page), json({...page, prs: [{...head, id: paper, status: "withdrawn"}], next: null})]);
  const resolved = await new PeerpediaApi(origin, transport).prs(paper);
  expect(resolved).toEqual(["pending", "withdrawn"].map((status: string, index: number): object =>
    ({id: index ? paper : submission, owner: "author", submissionId: submission, hash: v4.hash, status})));
  expect(transport.routes).toEqual([`/api/v1/papers/${paper}/prs/`, `/api/v1/papers/${paper}/prs/?offset=100`]);
  for (const bad of [{...page, next: 0}, {...page, next: "https://other/"}, {...page, paper_id: submission},
    {...page, prs: [{...head, status: "superseded"}]}]) await expect(api([bad]).prs(paper)).rejects.toThrow(ProtocolError);
  await expect(api([page, page]).prs(paper)).rejects.toThrow(ProtocolError);
});

test("reads the account and sends credentials only with that request", async (): Promise<void> => {
  const transport = new Responses([json({username: "writer", scopes: ["propose"], expires_at: "2027-01-01T00:00:00Z",
    agreement: {version: "1", accepted: true, url: "/agreements/"}})]);
  const api = new PeerpediaApi(origin, transport);
  expect((await api.me("test-token")).agreement.url).toBe(origin + "/agreements/");
  expect(transport.routes).toEqual(["/api/v1/me/"]);
  expect(transport.authorization).toEqual(["Bearer test-token"]);
});

test("separates network and HTTP failures from malformed UTF-8 and invalid JSON", async (): Promise<void> => {
  const network = new TransportError("network");
  const encoded = JSON.stringify(v4);
  const transport = new Responses([network, {...json({}), status: 404},
    {...json({}), body: Buffer.from([0x22, 0xc3, 0x28, 0x22])}, {...json({}), body: Buffer.from("{")},
    {...json({}), body: Buffer.from(encoded.replace('"contributor_id":7', '"contributor_id":9007199254740992'))}]);
  const api = new PeerpediaApi(origin, transport);
  await expect(api.proposalSnapshot(submission)).rejects.toBe(network);
  await expect(api.proposalSnapshot(submission)).rejects.toThrow(HttpStatusError);
  for (let attempt = 0; attempt < 2; attempt++)
    await expect(api.proposalSnapshot(v4.manifest.submission_id)).rejects.toThrow(ProtocolError);
});

test("validates current document format and preserves server source", (): void => {
  const replacement = singleFile(42, "\ufffd");
  expect(verifySnapshot(replacement).document.markdown).toBe("\ufffd");
  const shifted = rehash({...replacement, manifest: {...replacement.manifest, submitted_at: "2024-03-01T00:30:00.123456+02:00"}});
  expect(verifySnapshot(shifted).publicId).toBe(shifted.snapshot_identifier);
  for (const patch of [
    {format: "peerpedia-submission-v5"},
    {primary_category: null},
  ]) {
    const changed = rehash({...v4, manifest: {...v4.manifest, ...patch}} as Receipt);
    expect((): unknown => verifySnapshot(changed)).toThrow(ProtocolError);
  }
});
