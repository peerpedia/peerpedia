import type { RenderedDocument } from "../../packages/peerpedia-renderer/core.mjs";
import type { PublicationDocument } from "../src/project/publication";

export interface RenderRequest {
  id: string;
  revision: string;
  document: PublicationDocument;
}

export type RenderPage = Pick<
  RenderedDocument["pages"][number],
  "id" | "title" | "html"
>;

export interface RenderSuccess extends Pick<RenderRequest, "id" | "revision"> {
  pages: readonly RenderPage[];
}

export interface RenderFailure extends Pick<RenderRequest, "id" | "revision"> {
  error: { message: string; file?: string; line?: number; column?: number };
}

export type RenderResponse = RenderSuccess | RenderFailure;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function failure(
  request: Pick<RenderRequest, "id" | "revision">,
  message: string,
): RenderFailure {
  return { id: request.id, revision: request.revision, error: { message } };
}
