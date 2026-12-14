import type { Clock } from '../../src/core/clock'
import { createManualClock, type ManualClock } from '../../src/testing/index'

/** Lets every pending microtask and promise callback run. */
export const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** Manual clock for deterministic tests: the public `promisepilot/testing` one. */
export type TestClock = ManualClock

export const createTestClock = (start = 0): TestClock => createManualClock({ now: start })

/** Clock whose timers fire on the next microtask, for fast bulk tests. */
export function createInstantClock(): Clock {
  const cleared = new Set<unknown>()
  let seq = 0
  return {
    now: () => 0,
    setTimeout(fn) {
      const id = ++seq
      queueMicrotask(() => {
        if (!cleared.delete(id)) fn()
      })
      return id
    },
    clearTimeout(id) {
      cleared.add(id)
    },
  }
}

/** Settles a promise into a tagged result without letting it reject unhandled. */
export function settle<T>(promise: Promise<T>): {
  readonly state: 'pending' | 'fulfilled' | 'rejected'
  value?: T
  error?: unknown
} {
  const out: { state: 'pending' | 'fulfilled' | 'rejected'; value?: T; error?: unknown } = {
    state: 'pending',
  }
  promise.then(
    (value) => {
      out.state = 'fulfilled'
      out.value = value
    },
    (error: unknown) => {
      out.state = 'rejected'
      out.error = error
    },
  )
  return out
}
