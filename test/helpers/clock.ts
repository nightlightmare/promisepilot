import type { Clock } from '../../src/core/clock'

/** Lets every pending microtask and promise callback run. */
export const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

export interface TestClock extends Clock {
  /** Moves time forward, firing due timers in order and flushing promises between them. */
  advance(ms: number): Promise<void>
  /** Number of timers that are scheduled and not cleared. */
  readonly timers: number
}

/** Manual clock for deterministic tests. */
export function createTestClock(start = 0): TestClock {
  let now = start
  let seq = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    now: () => now,
    setTimeout(fn, ms) {
      seq += 1
      timers.set(seq, { at: now + Math.max(0, ms), fn })
      return seq
    },
    clearTimeout(id) {
      timers.delete(id as number)
    },
    get timers() {
      return timers.size
    },
    async advance(ms) {
      const target = now + ms
      for (;;) {
        // oxlint-disable-next-line no-await-in-loop -- timers must fire one at a time
        await flush()
        let next: [number, { at: number; fn: () => void }] | undefined
        for (const entry of timers) {
          if (entry[1].at <= target && (!next || entry[1].at < next[1].at)) next = entry
        }
        if (!next) break
        timers.delete(next[0])
        now = next[1].at
        next[1].fn()
      }
      now = target
      await flush()
    },
  }
}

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
