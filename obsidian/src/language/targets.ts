import type { LabelTarget } from "./index";
export function findTarget(key: string, labels: readonly LabelTarget[]): LabelTarget | null {
  const matches = labels.filter((label: LabelTarget): boolean => label.key === key.normalize("NFC"));
  return matches.length === 1 ? matches[0] : null;
}
