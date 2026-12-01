import { expect, test } from "vitest";
import { storedIdentity } from "../src/remote/account";

test("settings accept only a current account with a native secret reference", (): void => {
  const current = {origin: "https://peerpedia.dev", username: "writer", secret: "writing-token"};
  expect(storedIdentity(current)).toEqual(current);
  expect(storedIdentity({...current, secret: undefined})).toBeNull();
  expect(storedIdentity({...current, origin: "https://peerpedia.dev/path"})).toBeNull();
  expect(storedIdentity({...current, secret: ""})).toBeNull();
});
