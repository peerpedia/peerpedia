import { expect, test } from "vitest";

import { projectLabels } from "../src/language/analysis";
import { findTarget } from "../src/language/targets";
import { scanChapter, type Reference } from "../src/language/index";
import { editFixture, projectFixture } from "./fixtures";

const intro = "chapters/01 Introduction.md";
const proof = "chapters/02 Proof.md";
const bibliography = "references.yaml";

test("locates source keys in separate chapters and shared or inline bibliography", (): void => {
  const chapter = "# 😀 Heading {@sec:here}\r\n\r\n~~~math {@eq:one}\r\nx=1\r\n~~~\r\n\r\n```bibliography\r\ninline:\r\n  type: book\r\n  title: Sample\r\n```\r\n\r\nSee @thm:main and @example.";
  const shared = "# 😀 comment\r\n'example':\r\n  type: book\r\n  title: Example\r\n  versions: [{key: example-v2, relation: original}]\r\n";
  const project = editFixture(editFixture(projectFixture(), intro, chapter), bibliography, shared);
  const analysis = projectLabels(project);
  const tests = [
    ["sec:here", intro, "heading"],
    ["thm:main", proof, "environment"],
    ["eq:one", intro, "equation"],
    ["inline", intro, "bibliography"],
    ["example", bibliography, "bibliography"],
    ["example-v2", bibliography, "bibliography"],
  ] as const;
  for (const [key, path, kind] of tests) {
    const target = findTarget(key, analysis);
    expect(target).toMatchObject({ path, kind });
    const source = project.files.find((file: { path: string }): boolean => file.path === path)!.text;
    if (key !== "example-v2") expect(source.split("\n")[target!.line - 1]).toContain(key);
    else expect(source.split("\n")[target!.line - 1]).toContain("example");
  }

  expect((scanChapter(chapter,"").references.find((reference: Reference): boolean => reference.from <= (chapter.lastIndexOf("thm:main") + 2) && (chapter.lastIndexOf("thm:main") + 2) <= reference.to) ?? null)?.key).toBe("thm:main");
  expect((scanChapter(chapter,"").references.find((reference: Reference): boolean => reference.from <= (chapter.indexOf("sec:here") + 2) && (chapter.indexOf("sec:here") + 2) <= reference.to) ?? null)?.key).toBe("sec:here");
  expect((scanChapter("Literal `@example` and \\@example","").references.find((reference: Reference): boolean => reference.from <= (12) && (12) <= reference.to) ?? null)).toBeNull();
  expect((scanChapter("Literal `@example` and \\@example","").references.find((reference: Reference): boolean => reference.from <= (28) && (28) <= reference.to) ?? null)).toBeNull();
});

test("rejects duplicate normalized labels in one chapter and across files", (): void => {
  const chapter = "# 😀 One {@thm:e\u0301}\n\n::: theorem {@thm:é}\nText.\n:::\n";
  const project = editFixture(editFixture(projectFixture(), intro, chapter), proof, "# Other {@thm:é}\n");
  const analysis = projectLabels(project);
  expect(findTarget("thm:é", analysis)).toBeNull();
  expect(findTarget("thm:e\u0301", analysis)).toBeNull();
});

test("invalid definitions cannot become targets and use upstream diagnostics", (): void => {
  const source = "# 😀 One {@bad.}\n\n::: theorem {@bad label}\nText.\n:::\n";
  const project = editFixture(projectFixture(), intro, source);
  const analysis = projectLabels(project);
  expect(findTarget("bad.", analysis)).toBeNull();
  expect(findTarget("bad label", analysis)).toBeNull();
});

test("a revised bibliography invalidates the old key and uses the upstream source line", (): void => {
  const before = projectFixture();
  const after = editFixture(before, bibliography, "# 😀 Notes\r\nrenamed:\r\n  type: book\r\n  title: Example\r\n");
  const previous = projectLabels(before);
  const current = projectLabels(after);
  expect(current).not.toEqual(previous);
  expect(findTarget("example", previous)).toMatchObject({line: 1});
  expect(findTarget("example", current)).toBeNull();
  expect(findTarget("renamed", current)).toMatchObject({path: bibliography, line: 2});
});

test("recognizes labels alongside normal heading attributes without treating prose as a definition", (): void => {
  const source = "# 😀 Title {@sec:typed .chapter}\n\n## Other {.extra @sec:other}\n\nLook at [a theorem](@thm:main).";
  const analysis = projectLabels(editFixture(projectFixture(), intro, source));
  for (const key of ["sec:typed", "sec:other"]) {
    const target = findTarget(key, analysis);
    expect(source.split("\n")[target!.line - 1]).toContain(key);
  }
  expect((scanChapter(source,"").references.find((reference: Reference): boolean => reference.from <= (source.lastIndexOf("@thm") + 2) && (source.lastIndexOf("@thm") + 2) <= reference.to) ?? null)?.key).toBe("thm:main");
  expect((scanChapter("[literal @fake](https://example.test)","").references.find((reference: Reference): boolean => reference.from <= (12) && (12) <= reference.to) ?? null)).toBeNull();
});

test("a bibliography duplicate and a chapter label never resolve to an arbitrary file", (): void => {
  const project = editFixture(projectFixture(), intro, "# 😀 Heading {@example}\n");
  const analysis = projectLabels(project);
  expect(findTarget("example", analysis)).toBeNull();
});

test("only a heading's terminal attribute group declares its label", (): void => {
  const source = [
    "# Heading {.chapter} {@sec:class-first}",
    "",
    "See @sec:class-first.",
    "",
    "## Heading {@sec:class-second} {.chapter}",
    "",
    "See @sec:class-second.",
  ].join("\n");
  const analysis = projectLabels(editFixture(projectFixture(), intro, source));
  const valid = findTarget("sec:class-first", analysis);
  expect(valid).toMatchObject({ path: intro, kind: "heading" });
  expect(source.split("\n")[valid!.line - 1]).toContain("sec:class-first");
  expect((scanChapter(source,"").references.find((reference: Reference): boolean => reference.from <= (source.indexOf("sec:class-first")) && (source.indexOf("sec:class-first")) <= reference.to) ?? null)?.key).toBe("sec:class-first");
  expect(findTarget("sec:class-second", analysis)).toBeNull();
  expect((scanChapter(source,"").references.find((reference: Reference): boolean => reference.from <= (source.indexOf("sec:class-second")) && (source.indexOf("sec:class-second")) <= reference.to) ?? null)?.key).toBe("sec:class-second");
});

test("indexes ordered and alphabetic list labels with upstream line locations", (): void => {
  const source = "# 😀 List\n\n1. {@item:one} A labelled item.\n\n(a) {@item:two} A labelled item.\n\nSee @item:one and @item:two.";
  const analysis = projectLabels(editFixture(projectFixture(), intro, source));
  for (const key of ["item:one", "item:two"]) {
    const target = findTarget(key, analysis);
    expect(target).toMatchObject({ path: intro, kind: "item" });
    expect(source.split("\n")[target!.line - 1]).toContain(key);
    expect((scanChapter(source,"").references.find((reference: Reference): boolean => reference.from <= (source.indexOf(key)) && (source.indexOf(key)) <= reference.to) ?? null)?.key).toBe(key);
    expect((scanChapter(source,"").references.find((reference: Reference): boolean => reference.from <= (source.lastIndexOf(key)) && (source.lastIndexOf(key)) <= reference.to) ?? null)?.key).toContain(key);
  }
});

test.each(["-", "*", "+"])("keeps a braced reference inside a %s bullet from declaring an item", (marker: string): void => {
  const source = `# Bullets\n\n${marker} {@item:bullet} A bullet.\n`;
  const use = "# Other Chapter\n\nSee @item:bullet.";
  const project = editFixture(editFixture(projectFixture(), intro, source), proof, use);
  const analysis = projectLabels(project);
  expect(findTarget("item:bullet", analysis)).toBeNull();
  expect((scanChapter(source,"").references.find((reference: Reference): boolean => reference.from <= (source.indexOf("item:bullet")) && (source.indexOf("item:bullet")) <= reference.to) ?? null)?.key).toBe("item:bullet");
});

test("requires the renderer's label boundary and attributes items after CRLF and emoji", (): void => {
  const source = "# 😀 List\r\n\r\n1. {@item:punctuated}!\r\n2. {@item:real} Text.\r\n";
  const analysis = projectLabels(editFixture(projectFixture(), intro, source));
  expect(findTarget("item:punctuated", analysis)).toBeNull();
  const real = findTarget("item:real", analysis);
  expect(real).toMatchObject({ path: intro, kind: "item" });
  expect(source.split("\n")[real!.line - 1]).toContain("item:real");
});
