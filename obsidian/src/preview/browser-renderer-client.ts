import type { Pool } from "workerpool";
import { LocalTasks } from "../host/worker";
import {
  failure,
  type RenderRequest,
  type RenderResponse,
} from "../../renderer/protocol";

declare const __PEERPEDIA_RENDERER_WORKER__: string;
export type RenderService = Pick<BrowserRendererClient, "render">;

export class BrowserRendererClient extends LocalTasks {
  constructor(
    source: string = __PEERPEDIA_RENDERER_WORKER__,
    factory?: (source: string) => Pool,
  ) {
    super(source, factory);
  }

  async render(
    request: RenderRequest,
    signal: AbortSignal,
  ): Promise<RenderResponse> {
    try {
      return await this.execute<RenderResponse>("render", [request], signal);
    } catch (error: unknown) {
      return failure(
        request,
        error instanceof Error ? error.message : "Local rendering failed.",
      );
    }
  }
}
