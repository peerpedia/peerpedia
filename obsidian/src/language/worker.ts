import { worker } from "workerpool";
import { previewCitationRename } from "../bibliography/rename";
import { projectLabels } from "./analysis";
import type { LanguageInputs, LanguageOutputs } from "./worker-protocol";

worker({
  citationRename: (input: LanguageInputs["citationRename"]): LanguageOutputs["citationRename"] =>
    previewCitationRename(input.project, input.from, input.to),
  labels: projectLabels,
});
