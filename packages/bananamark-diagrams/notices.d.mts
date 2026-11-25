export function engineLicense(metadata: {
  name: string;
  version: string;
}): Promise<string | undefined>;
export function resourceNotices(
  engines?: readonly ("typst" | "tikzkit")[],
): Promise<string[]>;
