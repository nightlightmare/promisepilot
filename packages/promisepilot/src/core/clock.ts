/**
 * Source of time and timers. Inject your own to drive time manually in tests.
 * `setTimeout` returns an opaque handle that is only passed back to `clearTimeout`.
 */
export interface Clock {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(id: unknown): void
}

/** Clock backed by `Date.now` and the global timers. */
export const defaultClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
}
