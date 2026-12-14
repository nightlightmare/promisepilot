/**
 * Anything that runs a task with `run(fn, { signal })`: a `Limiter`, a keyed limiter's `get(key)`,
 * a distributed limiter's `get(key)`. `fn` gets a signal that aborts when the task is cancelled.
 */
export interface Runner {
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { signal?: AbortSignal }): Promise<T>
}
