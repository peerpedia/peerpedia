export interface PaperSource {
  path: string;
  source: string;
}
export interface PaperIssue {
  path: string;
  message: string;
}
export const PAPER_LIMITS: Readonly<{
  chapters: number;
  textBytes: number;
  diagrams: number;
  diagramBytes: number;
}>;
export function byteLength(value: string): number;
export function diagramSizes(source: string): readonly number[];
export function diagramIssue(total: number, size: number): string | undefined;
export function validatePaper(
  chapters: PaperSource[],
  bibliography?: PaperSource,
  scan?: (source: string) => readonly number[],
): PaperIssue[];
