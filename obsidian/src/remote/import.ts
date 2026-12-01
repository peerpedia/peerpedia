import { planMergedFiles } from "./merge";
import { chapterFiles, chapterId, chapterName, compareChapterNames } from "../project/chapters";
import { UserFacingError } from "../user-error";
import { type FileChange, type ProjectStore } from "../project/store";
import type { ProjectSnapshot } from "../project/types";
import type { PublicationDocument } from "../project/publication";
import type { PeerpediaApi } from "./api";
import type { RemoteBinding, RemoteTarget, VerifiedSnapshot } from "./types";

export function importChanges(snapshot: VerifiedSnapshot): readonly FileChange[] {
  return planMergedFiles(null, snapshot.document);
}

/** Compare the local filename representation without modifying the verified remote snapshot. */
export function localDocument(snapshot: VerifiedSnapshot): PublicationDocument {
  const document = snapshot.document, paths = chapterFiles(document.chapters);
  const chapters = document.chapters.map((chapter: PublicationDocument["chapters"][number], index: number): PublicationDocument["chapters"][number] =>
    ({...chapter, id: chapterId(paths[index]), title: chapterName(paths[index])}));
  chapters.sort((a: PublicationDocument["chapters"][number], b: PublicationDocument["chapters"][number]): number => compareChapterNames(a.title, b.title));
  return {...document, chapters, markdown: chapters.length ? chapters.map((chapter: PublicationDocument["chapters"][number]): string => chapter.markdown).join("\n\n") : document.markdown};
}

export async function importPaper(target: RemoteTarget, root: string, api: PeerpediaApi, store: ProjectStore,
  current: () => boolean = (): boolean => true, onCommit?: () => void): Promise<ProjectSnapshot> {
  const live = (): void => { if (!current()) throw new UserFacingError("Import canceled."); };
  live();
  const historical = target.kind === "snapshot" ? await api.proposalSnapshot(target.identifier) : null;
  const working = historical?.snapshot ?? await api.current(target.identifier);
  live();
  const accepted = target.kind === "paper" ? working : await api.current(target.expectedPaperIdentifier ?? working.paperId);
  if (accepted.paperId !== working.paperId || accepted.status !== "accepted") throw new UserFacingError("The version link points to a different paper than the snapshot.");
  const changes = importChanges(working);
  const binding: RemoteBinding = {schemaVersion:2,origin:api.origin,paperId:working.paperId,acceptedBase:accepted,
    workingBase:working,lastSubmitted:null,activePr:null,
    ...(historical?.proposal ? {proposalSource:{...historical.proposal,snapshot:working}} : {})};
  live();
  onCommit?.();
  return store.create(root,changes,binding);
}
