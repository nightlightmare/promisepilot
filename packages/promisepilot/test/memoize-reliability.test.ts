import { describe, expect, it, vi } from 'vitest'
import { memoizeAsync } from '../src/cache/memoize'
import { createTestClock, flush } from './helpers/clock'

interface NodeLikeProcess {
  on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
}

describe('memoizeAsync: reliability', () => {
  it('removes every abort listener it added (10 000 calls on one long-lived signal)', async () => {
    const clock = createTestClock()
    let n = 0
    // Hits, joins, misses, stale hits with refreshes, failures and cancelled calls.
    const m = memoizeAsync(
      async (k: number) => {
        await Promise.resolve()
        if (++n % 7 == 0) throw new Error('flaky')
        return k
      },
      { ttl: 5, staleWhileRevalidate: 5, maxKeys: 50, clock },
    )
    const c = new AbortController()
    const add = vi.spyOn(c.signal, 'addEventListener')
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    for (let i = 0; i < 100; i++) {
      const round = Array.from({ length: 100 }, (_, j) => m((i * 100 + j) % 120, c.signal))
      // Callers with their own signal that leave: some calls are cancelled.
      const leaving = new AbortController()
      round.push(m(1000 + i, leaving.signal))
      leaving.abort()
      // oxlint-disable-next-line no-await-in-loop -- one round at a time
      await Promise.allSettled(round)
      // oxlint-disable-next-line no-await-in-loop -- one round at a time
      await clock.advance(1)
    }
    expect(add.mock.calls.length).toBeGreaterThan(1000)
    expect(remove).toHaveBeenCalledTimes(add.mock.calls.length)
    expect(clock.timers).toBe(0)
  })

  it('produces no unhandled rejections on failed and cancelled refreshes and cancelled shared calls', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (globalThis as unknown as { process: NodeLikeProcess }).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      let fail = false
      // Ignores its signal and settles late, after its callers left or its key was deleted.
      const m = memoizeAsync(
        (k: string, _signal: AbortSignal) =>
          new Promise<string>((resolve, reject) =>
            clock.setTimeout(() => (fail ? reject(new Error(`late ${k}`)) : resolve(k)), 10),
          ),
        { ttl: 10, staleWhileRevalidate: 100, clock },
      )
      const handled: Promise<unknown>[] = []
      const call = (p: Promise<unknown>) => handled.push(p.catch((e: unknown) => e))

      // Warm two keys.
      call(m('a'))
      call(m('b'))
      await clock.advance(10)
      await clock.advance(10)
      fail = true
      // A failed refresh.
      call(m('a'))
      await clock.advance(10)
      // A refresh cancelled by delete, then by clear.
      call(m('a'))
      m.delete('a')
      call(m('b'))
      m.clear()
      // Cancelled shared calls: every caller leaves.
      for (const k of ['c', 'd']) {
        const c1 = new AbortController()
        const c2 = new AbortController()
        call(m(k, c1.signal))
        call(m(k, c2.signal))
        c1.abort()
        c2.abort(new Error('why'))
      }
      // A deleted call whose last waiter then leaves.
      const c3 = new AbortController()
      call(m('e', c3.signal))
      m.delete('e')
      c3.abort()
      // Already aborted signals and keys that cannot be computed.
      call(m('f', AbortSignal.abort()))
      call(m(1n as unknown as string))

      await clock.advance(100)
      await Promise.all(handled)
      await flush()
      expect(unhandled).toEqual([])
      expect(clock.timers).toBe(0)
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })

  it('handles a burst of concurrent distinct keys over maxKeys in linear time', async () => {
    const m = memoizeAsync(async (k: number) => k, { maxKeys: 10 })
    const all: Promise<number>[] = []
    for (let i = 0; i < 50_000; i++) all.push(m(i))
    expect(m.size).toBe(50_000)
    await Promise.all(all)
    expect(m.size).toBe(10)
  }, 10_000)
})
