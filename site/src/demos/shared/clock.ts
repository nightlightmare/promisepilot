import type { Clock } from 'promisepilot'

/** A `Clock` on real time, run `speed` times as fast, whose timers can all be cleared at once. */
export interface ScaledClock extends Clock {
  speed: number
  /** Changes the speed from now on; timers already scheduled keep their real delay. */
  setSpeed(speed: number): void
  /** Clears every timer scheduled and not yet fired (Reset). */
  clearAll(): void
}

/**
 * The demos' clock (docs/design/promo.md Q23): real waits in the browser, slowed down by the speed
 * selector. Tests pass `createManualClock()` wherever this clock goes.
 */
export function createScaledClock(speed = 1): ScaledClock {
  let realStart = performance.now()
  let virtualStart = 0
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const clock: ScaledClock = {
    speed,
    now: () => virtualStart + (performance.now() - realStart) * clock.speed,
    setSpeed(next) {
      virtualStart = clock.now()
      realStart = performance.now()
      clock.speed = next
    },
    setTimeout(fn, ms) {
      const id = setTimeout(
        () => {
          timers.delete(id)
          fn()
        },
        Math.max(0, ms) / clock.speed,
      )
      timers.add(id)
      return id
    },
    clearTimeout(id) {
      timers.delete(id as ReturnType<typeof setTimeout>)
      clearTimeout(id as ReturnType<typeof setTimeout>)
    },
    clearAll() {
      for (const id of timers) clearTimeout(id)
      timers.clear()
    },
  }
  return clock
}
