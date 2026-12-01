import { toPublicationDocument } from "../src/project/publication";
import { BrowserRendererClient } from "../src/preview/browser-renderer-client";
import { makeProject, edit } from "./fixture";

/** Exercise workerpool's cancellation directly; native preview event handling is covered in the host probe. */
export async function cancellation(): Promise<Record<string, unknown>[]> {
  const client = new BrowserRendererClient();
  const results: Record<string, unknown>[] = [];
  let project = makeProject(64), active = new AbortController();
  try {
    const pending: Promise<void>[] = [];
    for (let i = 0; i < 8; i++) {
      active.abort();
      active = new AbortController();
      project = edit(project);
      const signal = active.signal, start = performance.now();
      pending.push(client.render({id: String(i), revision: project.revision, document: toPublicationDocument(project)}, signal)
        .then((): void => { results.push({elapsedMs: Math.round(performance.now() - start), cancelled: signal.aborted}); }));
      await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 650); });
    }
    await Promise.all(pending);
    return results;
  } finally { active.abort(); await client.dispose(); }
}
