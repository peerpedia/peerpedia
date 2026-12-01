import { FormRequest } from "../src/ui/form-request";
import { expect, test } from "vitest";
test("a new edit, a newer preview, closing the form and a changed project each invalidate asynchronous form output", (): void => {
  const work = new FormRequest();
  let current = true;
  const check = (): boolean => current;
  const initial = work.begin(check);
  const preview = work.begin(check);
  expect(initial()).toBe(false);
  work.cancel();
  expect(preview()).toBe(false);
  const latest = work.begin(check);
  expect(latest()).toBe(true);
  current = false;
  expect(latest()).toBe(false);
});
