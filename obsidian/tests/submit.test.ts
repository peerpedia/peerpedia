import { localDocument } from "../src/remote/import";
import { expect, test } from "vitest";
import { prepareSubmission } from "../src/remote/submit";
import { project, binding, account, origin, details } from "./fixtures/publishing";
import { rehash, receipt, type Receipt } from "./fixtures/publishing";
import { verifyReceipt } from "../src/remote/submit";
import { sourceDigest } from "../src/project/store";
import { type ProjectSnapshot } from "../src/project/types";

test("updates create a new proposal against the accepted base", (): void => {
  const request = prepareSubmission(project,binding,account,"new-pr",details);
  expect(JSON.parse(request.payloadJson)).toMatchObject({paper_id:binding.paperId,base_hash:binding.acceptedBase.hash});
  expect(JSON.parse(request.payloadJson)).not.toHaveProperty("pull_request_id");
});

test("selected loopback and site agreement, token scopes, metadata normalization", ():void => {
  const loopback = "http://127.0.0.1:9181";
  const remote = {...account,agreement:{...account.agreement,url:loopback+"/terms"}};
  const draft:ProjectSnapshot = {...project,config:{...project.config,title:"   actual title "}};
  const request = prepareSubmission(draft,null,remote,"publish",{...details,explanation:"  "},loopback);
  expect(request.origin).toBe(loopback);
  expect(JSON.parse(request.payloadJson)).toMatchObject({title:"actual title",explanation:"Initial publication."});
  expect((): unknown => prepareSubmission(project,null,{...remote,scopes:["propose"]},"publish",details)).toThrow(/scope/);
  expect((): unknown => prepareSubmission(project,null,{...remote,agreement:{...remote.agreement,accepted:false}},"publish",details)).toThrow(/website/);
});
test("self-consistent snapshots with different submitted content, identity, AI flag or proposal are refused", ():void => {
  const request = prepareSubmission(project,binding,account,"new-pr",details);
  const valid = receipt(binding.acceptedBase.hash,"00000000-0000-0000-0000-0000000000ac",1);
  expect(verifyReceipt(request,valid).snapshot.hash).toBe(valid.hash);
  const mutations:((row:Receipt)=>void)[] = [
    (row:Receipt):void => { row.manifest.title+="!"; },(row:Receipt):void => { row.manifest.authors+="!"; },
    (row:Receipt):void => { row.manifest.abstract+="!"; },(row:Receipt):void => { row.manifest.explanation+="!"; },
    (row:Receipt):void => { row.manifest.primary_category="cs.CL"; },(row:Receipt):void => { row.manifest.secondary_categories=[]; },
    (row:Receipt):void => { row.manifest.license="different"; },(row:Receipt):void => { row.manifest.paper_id=row.manifest.submission_id; },
    (row:Receipt):void => { row.manifest.base_hash=null; },(row:Receipt):void => { row.manifest.contributor_name="other"; },
    (row:Receipt):void => { row.pull_request!.id="invalid"; },(row:Receipt):void => { row.pull_request!.snapshot=2; },
    (row:Receipt):void => { row.ai_assisted=true; },(row:Receipt):void => {
      row.bibliography+="!"; row.manifest.bibliography_sha256=sourceDigest(Buffer.from(row.bibliography)); },
    (row:Receipt):void => {
      row.chapters.reverse(); row.manifest.chapters.reverse(); row.markdown=row.chapters.map((c:Receipt["chapters"][number]):string=>c.markdown).join("\n\n");
      row.manifest.markdown_sha256=sourceDigest(Buffer.from(row.markdown)); },
  ];
  for (const mutate of mutations) {
    const row = structuredClone(valid);
    mutate(row);
    expect(():unknown => verifyReceipt(request,rehash(row))).toThrow();
  }
});

test("fresh submissions name required local metadata and a blank proposal explanation", (): void => {
  for (const [field,label] of [["title","title"],["authors","authors"],["abstract","abstract"],["primary_category","primary_category"],["license","license"]]) {
    const draft = {...project,config:{...project.config,[field]:""}};
    expect((): unknown => prepareSubmission(draft,null,account,"publish",details)).toThrow(new RegExp(label,"i"));
  }
  expect((): unknown => prepareSubmission(project,binding,account,"new-pr",{...details,explanation:"  "})).toThrow(/explanation/i);
});
