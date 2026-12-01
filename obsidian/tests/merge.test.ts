import { expect, test } from "vitest";
import { mergeDocuments, planMergedFiles, resolveMerge, mergeSource, type MergeResult } from "../src/remote/merge";
import { toPublicationDocument, type PublicationDocument } from "../src/project/publication";
import { editFixture, projectFixture } from "./fixtures";

const project = projectFixture();
const doc = toPublicationDocument(project);
type Chapter = PublicationDocument["chapters"][number];
const page = (id: string, markdown: string): Chapter => ({id, title:id, markdown});
const book = (...chapters: Chapter[]): PublicationDocument => ({...doc,chapters,markdown:chapters.map((ch: Chapter): string => ch.markdown).join("\n\n")});
const single = (markdown: string): PublicationDocument => ({...doc,chapters:[],markdown});

function choose(result: MergeResult, side: (local: string, remote: string, index: number) => string): string {
  let index = 0;
  return result.source.replace(/^<<<<<<< Local\n([\s\S]*?)^\|{7} Base\n[\s\S]*?^=======\n([\s\S]*?)^>>>>>>> Remote\n?/gm,
    (_match: string, local: string, remote: string): string => side(local,remote,index++));
}

test("different chapters, metadata fields and independent lines retain both sources with library merge regions", (): void => {
  const base = book(page("a","one\ntwo\nthree"),page("b","B"));
  const local = {...book(page("a","ONE\ntwo\nthree"),page("b","local B")),title:"local title"};
  const remote = {...book(page("a","one\ntwo\nTHREE"),page("b","B")),license:"remote license"};
  const result = mergeDocuments(base,local,remote);
  expect(result.conflict).toBe(false);
  expect(resolveMerge(result)).toMatchObject({title:local.title,license:remote.license,markdown:"ONE\ntwo\nTHREE\n\nlocal B"});
});
test("native conflict markers retain the base and independently merged surrounding edits", (): void => {
  const result = mergeDocuments(single("a\nb\nc\nd\ne\nf\ng"),single("A\nb\nL\nd\nE\nf\ng"),single("a\nb\nR\nd\nQ\nf\nG"));
  expect(result.conflict).toBe(true);
  expect(result.source.match(/^<<<<<<< Local$/gm)).toHaveLength(2);
  expect((): unknown => resolveMerge(result)).toThrow(/Resolve all conflicts/);
  const source = choose(result,(local: string, remote: string, index: number): string => index === 0 ? remote : local.replace("E","custom"));
  expect(resolveMerge(result,source).markdown).toBe("A\nb\nR\nd\ncustom\nf\nG");
});
test("deletion versus edit requires a choice and filenames determine order", (): void => {
  const [a,b,c] = ["a","b","c"].map((id: string): Chapter => page(id,id));
  const removed = mergeDocuments(book(a,b),book(a),book(a,page("b","changed")));
  expect(removed.conflict).toBe(true);
  expect(resolveMerge(removed,choose(removed,(local: string): string => local)).chapters).toEqual([a]);
  const order = mergeDocuments(book(a,b,c),book(b,a,c),book(a,c,b));
  expect(order.conflict).toBe(false);
  expect(resolveMerge(order).chapters).toEqual([a,b,c]);
  const changed = editFixture(project,project.config.chapters![0].file,"updated");
  const planned = planMergedFiles(project,toPublicationDocument(changed));
  expect(planned.map((f:{path:string}):string => f.path)).toContain("chapters/01 Introduction.md");
  expect(planned.some((f:{path:string}):boolean => f.path === "chapters/intro.md")).toBe(false);
});
test("upstream conflicts retain exact CRLF bibliography bytes", (): void => {
  const bibliography = "# refs\r\na:\r\n  title: 'One' # original\r\n  x-field: unknown\r\n";
  const local = bibliography.replace("'One'","'Two'") + "l:\r\n  title: Local\r\n";
  const remote = bibliography.replace("unknown","updated") + "r:\r\n  title: Remote\r\n";
  const result = mergeDocuments({...doc,bibliography},{...doc,bibliography:local},{...doc,bibliography:remote});
  expect(result.conflict).toBe(true);
  expect(resolveMerge(result,choose(result,(local: string): string => local)).bibliography).toBe(local);
  expect(resolveMerge(result,choose(result,(_local: string, remote: string): string => remote)).bibliography).toBe(remote.replace("'One'", "'Two'"));
  const uncertain = mergeDocuments({...doc,bibliography},{...doc,bibliography:local},{...doc,bibliography:bibliography.replace("'One'","'Other'")});
  expect(uncertain.conflict).toBe(true);
});

test("editing a body heading does not rename a file and added chapters use filename order", (): void => {
  const c = (body:string):Chapter => ({id:"one",title:"Filename",markdown:"# "+body+"\n"});
  const conflict = mergeDocuments(book(c("Before")),book(c("Local")),book(c("Remote")));
  expect(conflict.conflict).toBe(true);
  expect(resolveMerge(conflict,choose(conflict,(local: string): string => local.replace("Local","Resolved"))).chapters[0].title).toBe("Filename");
  const [a,b,z] = ["a","b","z"].map((id:string):Chapter => page(id,id));
  const result = mergeDocuments(book(a,b),book(b,a),book(a,z,b));
  expect(result.conflict).toBe(false);
  expect(resolveMerge(result).chapters).toEqual([a,b,z]);
});

test("independent YAML edits follow the upstream merge without reserializing aliases", (): void => {
  const b = "a:\n  tags: &shared [one]\nb:\n  labels: *shared\n";
  const left = b.replace("one","two"), right = b.replace("labels","keywords");
  const review = mergeDocuments({...doc,bibliography:b},{...doc,bibliography:left},{...doc,bibliography:right});
  expect(review.conflict).toBe(false);
  expect(resolveMerge(review).bibliography).toBe(left.replace("labels","keywords"));
});

test("separately added case-equivalent IDs require a selectable resolution", ():void => {
  const anchor = page("chapter","old"), left = page("Appendix","mine"), right = page("appendix","theirs");
  const m = mergeDocuments(book(anchor),book(anchor,left),book(anchor,right));
  expect(m.conflict).toBe(true);
  expect(resolveMerge(m,choose(m,(local: string): string => local)).chapters).toEqual([left,anchor]);
  expect(resolveMerge(m,choose(m,(_local: string, remote: string): string => remote)).chapters).toEqual([right,anchor]);
});


test("malformed edited comparison text cannot produce a file plan", (): void => {
  const base = single("original"), local = single("local"), remote = single("remote");
  const result = mergeDocuments(base, local, remote);
  expect((): unknown => resolveMerge(result,"[broken YAML")).toThrow();
});

test("object key insertion order cannot create manuscript differences", (): void => {
  const reordered: PublicationDocument = {...doc, license:doc.license};
  delete (reordered as Partial<PublicationDocument>).secondary_categories;
  reordered.secondary_categories = doc.secondary_categories;
  expect(mergeSource(reordered)).toBe(mergeSource(doc));
  expect(mergeDocuments(doc,reordered,doc).conflict).toBe(false);
});
