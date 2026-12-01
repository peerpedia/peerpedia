import { localDocument } from "./import";
import { UserFacingError } from "../user-error";
import { toPublicationDocument } from "../project/publication";
import type { ProjectStore } from "../project/store";
import type { ProjectSnapshot } from "../project/types";
import type { PeerpediaApi } from "./api";
import { checkRemote } from "./controller";
import { mergeDocuments, planMergedFiles, resolveMerge, type MergeResult } from "./merge";
import type { ProposalSource, RemoteBinding, RemoteCheck, VerifiedSnapshot } from "./types";

export type MergeAxis = "accepted"|"proposal";
export interface Comparison {
  axis: MergeAxis;
  base: VerifiedSnapshot|null;
  proposal?: ProposalSource;
  target: VerifiedSnapshot;
  check: RemoteCheck;
  result: MergeResult;
  binding: RemoteBinding;
  digest: string;
  project: ProjectSnapshot;
}

function matches(a: VerifiedSnapshot, b: VerifiedSnapshot): boolean {
  return a.hash === b.hash && a.submissionId === b.submissionId && a.paperId === b.paperId;
}

export async function prepareMerge(project: ProjectSnapshot, axis: MergeAxis, store: ProjectStore, api: PeerpediaApi): Promise<Comparison> {
  const version = await store.readBindingVersion?.(project.root);
  if (!version?.binding || !version.digest || version.pendingWrite) throw new UserFacingError("Check the paper binding or recover the unfinished merge first.");
  const {binding,digest} = version;
  const selectedPr = binding.activePr?.id ?? binding.proposalSource?.id;
  const check = await checkRemote(binding,api,selectedPr);
  let target = check.current;
  let proposal: ProposalSource | undefined;
  if (axis === "proposal") {
    const head = check.activePr;
    if (!head || head.status !== "pending") throw new UserFacingError("There is no open proposal to compare.");
    const latest = await api.proposalSnapshot(head.submissionId);
    target = latest.snapshot;
    if (latest.proposal) proposal = {...latest.proposal, snapshot: target};
    if (latest.proposal?.id !== head.id || target.paperId !== binding.paperId || target.status !== head.status
      || target.submissionId !== head.submissionId || target.hash !== head.hash) throw new UserFacingError("The proposal version changed. Compare the versions again.");
  }
  const working = binding.workingBase;
  const retained = axis === "proposal" && binding.proposalSource?.id === proposal?.id ? binding.proposalSource?.snapshot : undefined;
  const base = binding.lastSubmitted && matches(binding.lastSubmitted, target) ? binding.lastSubmitted
    : retained ?? (working.status === "accepted" || matches(working, target)
      || (axis === "proposal" && binding.activePr?.id === proposal?.id && binding.activePr?.hash === working.hash) ? working
      : working.manifest.base_hash === binding.acceptedBase.hash ? binding.acceptedBase : null);
  const local = toPublicationDocument(project);
  const result = mergeDocuments(base ? localDocument(base) : null, local, localDocument(target));
  return {axis,base,target,result,check,binding,digest,project,proposal};
}

export async function applyMerge(comparison: Comparison, source: string, store: ProjectStore,
  live: () => boolean = (): boolean => true): Promise<ProjectSnapshot> {
  const {project,binding,digest,check} = comparison;
  const changes = planMergedFiles(project,resolveMerge(comparison.result,source));
  if (!live()) throw new UserFacingError("Merge canceled.");
  const next = {...binding,workingBase:comparison.target};
  if (comparison.axis === "accepted") {
    next.acceptedBase = check.current;
  } else {
    next.activePr = check.activePr;
    next.proposalSource = comparison.proposal;
  }
  return store.apply(project.root,project.revision,changes,{binding:next,expectedDigest:digest});
}
