import { checkDocument } from "bananamark-codemirror";
import { expect, test } from "vitest";
import { projectLabels } from "../src/language/analysis";
import { externalLabels } from "../src/host/suggest";
import { dialect } from "../src/language/index";
import { editFixture, projectFixture } from "./fixtures";

const path = "chapters/01 Introduction.md";
test("BananaMark checks syntax with the cross-chapter labels supplied by the adapter", (): void => {
  const project = projectFixture();
  const labels = externalLabels(projectLabels(project), path);
  expect(checkDocument("See @thm:main and @example.", {dialect, labels})).toEqual([]);
  expect(checkDocument("See @unknown.", {dialect, labels})).toHaveLength(1);
  const changed = editFixture(project, "chapters/02 Proof.md", "# No theorem");
  expect(checkDocument("See @thm:main.", {dialect, labels: externalLabels(projectLabels(changed), path)})).toHaveLength(1);
});
