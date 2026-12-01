import { z } from "zod";
import { UserFacingError } from "../user-error";

export interface ChapterSpec {
  id: string;
  title: string;
  file: string;
}

export const paperSchema = z.strictObject({
  title: z.string(),
  authors: z.string(),
  abstract: z.string(),
  primary_category: z.string().default(""),
  secondary_categories: z.array(z.string()).default([]),
  license: z.string().default(""),
  bibliography: z
    .string()
    .regex(/(?:^$|\.ya?ml$)/i, "Use a .yaml or .yml bibliography file.")
    .optional(),
});
export type PaperConfig = z.infer<typeof paperSchema> & {
  chapters?: ChapterSpec[];
};

export interface SourceFile {
  path: string;
  text: string;
  digest: string;
}

export interface ProjectSnapshot {
  root: string;
  revision: string;
  config: PaperConfig;
  files: readonly SourceFile[];
}

export class ProjectReadError extends UserFacingError {
  constructor(
    readonly path: string,
    message: string,
    readonly kind: "conflict" | "missing" = "conflict",
  ) {
    super(`Unable to read "${path}". ${message} Check the source file.`);
  }
}
