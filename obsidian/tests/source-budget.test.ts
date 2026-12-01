import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";

test("normal 80-column runtime source fits the agreed 3000-line budget", (): void => {
  const result = execFileSync(process.execPath,["node_modules/tsx/dist/cli.mjs","scripts/check-size.ts"],{encoding:"utf8"});
  const report: {total:number;limit:number;shared:number} = JSON.parse(result);
  expect(report.total).toBeLessThanOrEqual(report.limit);
  expect(report.shared).toBe(30);
});
