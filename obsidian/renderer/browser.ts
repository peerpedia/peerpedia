import { worker } from "workerpool";
import {
  DiagramCache,
  useDiagramCache,
} from "../../packages/peerpedia-renderer/browser/diagram-cache";
import { renderDocument } from "../../packages/peerpedia-renderer/browser/entry";
import { renderRequest } from "./render-request";
import type { RenderRequest, RenderResponse } from "./protocol";

useDiagramCache(new DiagramCache());
worker({
  render: (request: RenderRequest): Promise<RenderResponse> =>
    renderRequest(request, renderDocument),
});
