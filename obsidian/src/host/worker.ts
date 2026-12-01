import { pool, type Pool } from "workerpool";

/** workerpool owns queueing, RPC, timeouts, crashed workers and cancellation. */
export class LocalTasks {
  private readonly pool: Pool;
  private readonly url?: string;
  private closed = false;

  constructor(source: string, factory?: (source: string) => Pool) {
    if (factory) this.pool = factory(source);
    else {
      this.url = URL.createObjectURL(
        new Blob([source], { type: "text/javascript" }),
      );
      this.pool = pool(this.url, { workerType: "web", maxWorkers: 1 });
    }
  }

  protected async execute<T>(
    method: string,
    args: unknown[],
    signal?: AbortSignal,
  ): Promise<T> {
    if (this.closed) throw new Error("The local worker is closed.");
    signal?.throwIfAborted();
    const task = this.pool
      .exec<(...args: unknown[]) => T>(method, args)
      .timeout(40_000);
    const cancel = (): void => {
      task.cancel();
    };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      return await task;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  async dispose(): Promise<void> {
    this.closed = true;
    try {
      await this.pool.terminate(true);
    } finally {
      if (this.url) URL.revokeObjectURL(this.url);
    }
  }
}
