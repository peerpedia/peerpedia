import { expect, test } from "vitest";
import { PeerpediaApi } from "../src/remote/api";
import { snapshot, origin, account } from "./fixtures/publishing";
import raw from "../../tests/fixtures/publication-protocol/v4.json";
import type { HttpResponse, Transport } from "../src/remote/types";

test("a persisted association contains only identifiers and re-fetches its base", async (): Promise<void> => {
  const module = await import("../src/remote/session");
  const link = module.linkTo(origin, snapshot);
  expect(link).toEqual({origin,paperId:snapshot.paperId,acceptedId:snapshot.submissionId});
  const routes: string[] = [];
  const transport: Transport = {request: async (_origin: string, route: string): Promise<HttpResponse> => {
    routes.push(route);
    return {status:200,headers:{},body:Buffer.from(JSON.stringify(raw))};
  }};
  const session = await module.loadBinding(link, new PeerpediaApi(origin,transport));
  expect(session.binding.acceptedBase.hash).toBe(raw.hash);
  expect(routes).toContain("/api/v1/submissions/" + snapshot.submissionId + "/");
});
