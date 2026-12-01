import type { LabelTarget } from "../language/index";
export interface ExternalLabel { name: string; text: string; page: string }
export function externalLabels(labels: readonly LabelTarget[], path: string): ExternalLabel[] {
  return labels.filter((label: LabelTarget): boolean => label.path !== path)
    .map((label: LabelTarget): ExternalLabel => ({name: label.name, text: label.text, page: label.path}));
}
