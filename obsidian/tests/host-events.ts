import type { Debouncer, EventRef } from "obsidian";

type Handler = (...args: any[]) => unknown;
/** Minimal test doubles for the public host APIs; real behavior is checked in isolated Obsidian. */
export class Events {
  private readonly listeners = new Map<string, Set<Handler>>();
  on(name: string, callback: Handler): EventRef {
    const entries = this.listeners.get(name) ?? new Set<Handler>();
    entries.add(callback);
    this.listeners.set(name, entries);
    return {name, callback} as unknown as EventRef;
  }
  offref(ref: EventRef): void {
    const {name, callback} = ref as unknown as {name: string; callback: Handler};
    this.listeners.get(name)?.delete(callback);
  }
  trigger(name: string, ...args: unknown[]): void {
    for (const callback of this.listeners.get(name) ?? []) callback(...args);
  }
}
export function debounce<T extends unknown[], R>(callback: (...args: T) => R, delay: number, _resetTimer: boolean): Debouncer<T, R> {
  let timer: ReturnType<typeof setTimeout>;
  const run = (...args: T): void => {
    clearTimeout(timer);
    timer = setTimeout((): void => { callback(...args); }, delay);
  };
  return Object.assign(run, {cancel: (): void => clearTimeout(timer)}) as unknown as Debouncer<T, R>;
}
