import { expect, test } from "vitest";
import { publication, prepareSubmission, verifyReceipt } from "../src/remote/submit";
import { toPublicationDocument } from "../src/project/publication";
import { projectFixture } from "./fixtures";
import { account, details, receipt, rehash } from "./fixtures/publishing";
import { sourceDigest } from "../src/project/store";
import { discoverChapters } from "../src/project/chapters";
import type { SourceFile } from "../src/project/types";
import type { PublicationDocument } from "../src/project/publication";
type Chapter = PublicationDocument["chapters"][number];

const project = projectFixture();
project.config = discoverChapters(project.config,project.files.map((file: SourceFile): string => file.path));

test("submission uses the existing site's heading titles without rewriting local filenames or Markdown", (): void => {
  const local = toPublicationDocument(project), doc = publication(project);
  expect(local.chapters[0].title).toBe("01 Introduction");
  expect(doc.chapters[0].title).toBe("Introduction");
  expect(doc.chapters.map((chapter: Chapter): string => chapter.markdown)).toEqual(local.chapters.map((chapter: Chapter): string => chapter.markdown));
  expect(doc.markdown).toBe(local.markdown);
  const request = prepareSubmission(project,null,account,"publish",details);
  const row = receipt(null);
  Object.assign(row.manifest, {...doc,contributor_name:account.username,explanation:details.explanation});
  row.markdown = doc.markdown;
  row.bibliography = doc.bibliography;
  row.chapters = doc.chapters.map((chapter: Chapter): typeof row.chapters[number] => ({...chapter}));
  row.manifest.chapters = row.chapters.map((chapter: Chapter): typeof row.manifest.chapters[number] => ({id:chapter.id,title:chapter.title,markdown_sha256:sourceDigest(Buffer.from(chapter.markdown))}));
  expect(verifyReceipt(request,rehash(row)).snapshot.document).toEqual(doc);
  row.chapters[0].title = "Different title";
  expect((): unknown => verifyReceipt(request,rehash(row))).toThrow();
});
