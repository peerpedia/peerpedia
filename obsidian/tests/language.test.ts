import { expect, test } from "vitest";

import { projectLabels } from "../src/language/analysis";
import { editFixture, projectFixture } from "./fixtures";

const intro = "chapters/01 Introduction.md";
const proof = "chapters/02 Proof.md";

test("indexes draft labels before an incomplete declaration", (): void => {
  const source = "😀 see @unknown.\n\n::: theorem {@thm:draft}\nSome text.";
  const analysis = projectLabels(editFixture(projectFixture(), intro, source));
  expect(analysis).toEqual(expect.arrayContaining([expect.objectContaining({ key: "thm:draft" })]));
});

test("uses BananaMark’s entry location for an aliased bibliography version", (): void => {
  const yaml = "example:\n  type: book\n  title: &shared other\n  versions: [{relation: edition, key: *shared}]\n";
  const file = "references.yaml";
  const project = editFixture(editFixture(projectFixture(), file, yaml), intro, "See @other.\n");
  const analysis = projectLabels(project);
  expect(analysis).toContainEqual(expect.objectContaining({path:file, key:"other", kind:"bibliography", line:4}));
});
test("a lone CR cannot introduce an ordered-list label", (): void => {
  const result = projectLabels(editFixture(projectFixture(), intro, "Prose\r1. {@item:false} First"));
  expect(result.some((label: {key: string}): boolean => label.key === "item:false")).toBe(false);
});
test("navigation follows changed definitions, bibliography and CRLF positions", (): void => {
  let project = editFixture(projectFixture(), intro, "# Introduction\r\n\r\n😀 See @thm:main and [@example].\r\n");
  projectLabels(project);
  const edits: [string, string][] = [
    [proof, "# Proof\n\n::: theorem {@thm:renamed}\nCorrect.\n:::\n"],
    ["references.yaml", "other: {type: book, title: Other}\n"],
    [proof, "# Proof\n\n::: theorem {@thm:main}\nCorrect.\n:::\n"],
    [intro, "# Introduction\r\n\r\n::: theorem {@thm:main}\r\nDuplicate\r\n:::\r\nSee @thm:main.\r\n"],
    [proof, "# Proof\n\nNo definition.\n"],
    ["references.yaml", "example: [broken"],
    ["references.yaml", "example: {type: book, title: Restored}\n"],
    [intro, "# Introduction\r\n\r\n::: theorem {@thm:main}\r\nFixed.\r\n:::\r\nSee @thm:main and [@example].\r\n"],
  ];
  for (const [path, text] of edits) {
    project = editFixture(project, path, text);
    expect(projectLabels(project)).toBeInstanceOf(Array);
  }
});

test("navigation retains other chapters' labels during incomplete drafts", (): void => {
  const project = editFixture(editFixture(projectFixture(), intro, "See @thm:main."), proof,
    "::: theorem {@thm:main}\nUnclosed draft");
  const current = projectLabels(project);
  expect(current).toContainEqual(expect.objectContaining({path: proof, key: "thm:main"}));
});
