import { describe, expect, it } from 'vitest'
import { debounceAsync } from '../src/timing/debounce'
import { dedupe } from '../src/timing/dedupe'
import { latest } from '../src/timing/latest'
import { throttleAsync } from '../src/timing/throttle'
import { createTestClock } from './helpers/clock'

interface NodeLikeProcess {
  on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
}

describe('timing: reliability', () => {
  it('produces no unhandled rejections on any cancellation path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (globalThis as unknown as { process: NodeLikeProcess }).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      // Ignores its signal and fails late, after it was superseded or cancelled.
      const late = (_n: number, _signal: AbortSignal) =>
        new Promise<never>((_, reject) => clock.setTimeout(() => reject(new Error('late')), 50))
      const handled: Promise<unknown>[] = []
      const call = (p: Promise<unknown>) => handled.push(p.catch((e: unknown) => e))

      const shared = debounceAsync(late, 10, { clock, leading: true })
      call(shared(1))
      call(shared(2))
      await clock.advance(10) // supersedes the leading run
      call(shared.flush())
      shared.cancel()

      const rejecting = debounceAsync(late, 10, { clock, superseded: 'reject' })
      call(rejecting(1))
      call(rejecting(2))
      await clock.advance(10)
      call(rejecting(3))
      await clock.advance(10)

      const throttled = throttleAsync(late, 10, { clock, trailing: false })
      call(throttled(1))
      call(throttled(2))
      await clock.advance(10)
      throttled.cancel()

      const last = latest(late)
      call(last(1))
      call(last(2))
      last.cancel()

      const once = dedupe((n: number) => late(n, new AbortController().signal))
      call(once(1))
      call(once(1))

      await clock.advance(1000)
      await Promise.all(handled)
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })

  it('keeps no references to settled calls (1 000 debounced bursts)', async () => {
    const clock = createTestClock()
    const d = debounceAsync(async (n: number, _signal: AbortSignal) => n, 1, { clock })
    for (let i = 0; i < 1000; i++) {
      void d(i)
      // oxlint-disable-next-line no-await-in-loop -- one burst at a time
      await clock.advance(1)
    }
    expect(d.pending).toBe(false)
    expect(clock.timers).toBe(0)
  })
})
