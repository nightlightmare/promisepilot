import type { Clock } from '../core/clock'
import { delay } from '../core/range'

/** A `Clock` whose time only moves when the test says so. */
export interface ManualClock extends Clock {
  /**
   * Moves time forward by `ms` (finite, ≥ 0), firing every timer that falls due on the way in
   * due-time order (scheduling order on ties), with `now()` at each timer's due time. Before each
   * timer and at the end it yields one macrotask, so promise callbacks run and can schedule more
   * timers; those fire too if they are due within `ms`. Rejects with the error a timer throws.
   */
  advance(ms: number): Promise<void>
  /**
   * Fires every scheduled timer, including the ones they schedule, moving time to each; ends at
   * the last one's due time. Rejects after 10 000 timers, in case they reschedule forever.
   */
  runAll(): Promise<void>
  /** Number of timers that are scheduled and neither fired nor cleared. */
  readonly timers: number
}

export interface ManualClockOptions {
  /** Initial value of `now()`. Default `0`. */
  now?: number
}

type Timer = [at: number, fn: () => void]

const MAX_TIMERS = 10_000

// Yields one macrotask so every pending promise callback runs. `setImmediate` (Node, Bun, Deno)
// avoids the 1-4 ms clamp of a real `setTimeout(0)`.
const g = globalThis as { setImmediate?: (fn: () => void) => void }
const tick = () => new Promise<void>((resolve) => (g.setImmediate ?? setTimeout)(resolve))

/**
 * Creates a manual clock to pass as the `clock` option of promisepilot functions, so tests drive
 * time with `await clock.advance(ms)` instead of global fake timers.
 */
export function createManualClock(opts: ManualClockOptions = {}): ManualClock {
  let now = opts.now ?? 0
  let seq = 0
  const timers = new Map<number, Timer>()

  // Fires due timers one at a time until none is due by `until`; `max` bounds how many fire.
  const run = async (until: (at: number) => boolean, max: number) => {
    for (let n = 0; ; n++) {
      // oxlint-disable-next-line no-await-in-loop -- timers must fire one at a time
      await tick()
      let next: [number, Timer] | undefined
      for (const entry of timers) {
        if (until(entry[1][0]) && (!next || entry[1][0] < next[1][0])) next = entry
      }
      if (!next) return
      if (n == max) throw new Error(`runAll: more than ${max} timers fired`)
      timers.delete(next[0])
      now = next[1][0]
      next[1][1]()
    }
  }

  return {
    now: () => now,
    setTimeout(fn, ms) {
      timers.set(++seq, [now + (ms > 0 ? ms : 0), fn])
      return seq
    },
    clearTimeout(id) {
      timers.delete(id as number)
    },
    get timers() {
      return timers.size
    },
    async advance(ms) {
      const target = now + delay(ms, 'ms')
      await run((at) => at <= target, Infinity)
      now = target
    },
    runAll: () => run(() => true, MAX_TIMERS),
  }
}
