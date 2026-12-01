import { z } from "zod";
import { exactOrigin } from "./transport";
import { ProtocolError } from "./verify";
import type { AccountIdentity, AccountInfo } from "./types";

export const DEFAULT_ORIGIN = "https://peerpedia.dev";
const text = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^\x00-\x1f\x7f]+$/u);
const identitySchema = z.object({
  origin: z
    .url()
    .refine(
      (value: string): boolean => exactOrigin(value).protocol === "https:",
    ),
  username: text,
  secret: text,
});
const accountSchema = z.object({
  username: text,
  scopes: z.array(text),
  expires_at: z.iso.datetime({ offset: true }),
  agreement: z.object({ version: text, accepted: z.boolean(), url: text }),
});

export function storedIdentity(value: unknown): AccountIdentity | null {
  try {
    return identitySchema.parse(value);
  } catch {
    return null;
  }
}

export function decodeAccount(origin: string, value: unknown): AccountInfo {
  const account = accountSchema.parse(value),
    url = new URL(account.agreement.url, origin);
  if (url.origin !== origin || url.username || url.password)
    throw new ProtocolError();
  return {
    username: account.username,
    scopes: account.scopes,
    expiresAt: account.expires_at,
    agreement: { ...account.agreement, url: url.href },
  };
}
