import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";

import { PeerpediaApi } from "../src/remote/api";
import type { Transport } from "../src/remote/types";

const sample = {username: "writer", scopes: ["propose"], expires_at: "2030-01-01T00:00:00+00:00",
  agreement: {version: "2026", accepted: false, url: "/agreements/"}};
const origin = "https://peerpedia.invalid";

test("account API validates scope, expiry and the same-origin agreement", async (): Promise<void> => {
  let payload: unknown = sample;
  let status = 200;
  const transport: Transport = {request: vi.fn(async (): Promise<{status:number; headers:Record<string,string>; body:Uint8Array}> =>
    ({status, headers:{}, body:Buffer.from(JSON.stringify(payload))}))};
  const api = new PeerpediaApi(origin, transport);
  const token = randomUUID();
  for (payload of [{}, {...sample, scopes:"propose"}, {...sample, expires_at:"tomorrow"},
    {...sample, agreement:{...sample.agreement, accepted:1}}, {...sample, agreement:{...sample.agreement, url:"https://foreign.invalid/"}}]) {
    await expect(api.me(token)).rejects.toThrow();
  }
  payload = sample;
  status = 401;
  await expect(api.me(token)).rejects.toThrow();
  status = 200;
  expect(await api.me(token)).toMatchObject({
    username:"writer", scopes:["propose"], expiresAt:sample.expires_at,
    agreement:{accepted:false, url:origin + "/agreements/"},
  });
  expect(transport.request).toHaveBeenLastCalledWith(origin, "/api/v1/me/", "GET",
    expect.objectContaining({Authorization:"Bearer " + token}), null);
});
