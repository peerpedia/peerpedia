import type { CitationRename } from "../bibliography/rename";
import type { ProjectSnapshot } from "../project/types";
import type { LabelTarget } from "./index";

export interface LanguageInputs {
  citationRename: { project: ProjectSnapshot; from: string; to: string };
  labels: ProjectSnapshot;
}

export interface LanguageOutputs {
  citationRename: CitationRename;
  labels: readonly LabelTarget[];
}

export type LanguageKind = keyof LanguageInputs;
