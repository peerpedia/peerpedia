import type { Pool } from "workerpool";
import { LocalTasks } from "./worker";
import { UserFacingError } from "../user-error";
import type { LanguageInputs, LanguageKind, LanguageOutputs } from "../language/worker-protocol";

declare const __PEERPEDIA_LANGUAGE_WORKER__: string;

export class LanguageWorker extends LocalTasks {
  constructor(source: string = __PEERPEDIA_LANGUAGE_WORKER__, factory?: (source: string) => Pool) { super(source, factory); }

  async run<K extends LanguageKind>(kind: K, value: LanguageInputs[K], signal?: AbortSignal): Promise<LanguageOutputs[K]> {
    try { return await this.execute<LanguageOutputs[K]>(kind, [value], signal); }
    catch (error: unknown) { throw new UserFacingError(error instanceof Error ? error.message : "BananaMark could not process the source."); }
  }
}
