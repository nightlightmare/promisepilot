import * as fc from 'fast-check'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { AbortError, RetryError, StopRetry, TimeoutError } from '../src/core/errors'
import { retry, retryable, type AttemptContext, type RetryOptions } from '../src/retry/retry'
import { createInstantClock, createTestClock, settle } from './helpers/clock'

const never = <T>() => new Promise<T>(() => {})
type Fn = (ctx: AttemptContext & { signal: AbortSignal }) => Promise<unknown>
type OnRetry = NonNullable<RetryOptions['onRetry']>
type ShouldRetry = NonNullable<RetryOptions['shouldRetry']>
const response = (value: string, status = 503) =>
  new Response(null, { status, headers: { 'retry-after': value } })
const dateResponse = () => response('Wed, 21 Oct 2026 07:28:03 GMT')
const fixed = () => 0.5
// Deterministic delays: 'none' jitter gives 200, 400, 800, ...
const base = { jitter: 'none' as const }

/** Function that fails `failures` times with the given errors, then resolves with `value`. */
function flaky<T>(
  failures: number,
  value: T,
  error: (n: number) => unknown = (n) => new Error(`e${n}`),
) {
  let n = 0
  return vi.fn<Fn>(async () => {
    n += 1
    if (n <= failures) throw error(n)
    return value
  })
}

describe('retry', () => {
  it('resolves on the first attempt without calling onRetry', async () => {
    const onRetry = vi.fn<OnRetry>()
    const fn = flaky(0, 'ok')
    await expect(retry(fn, { onRetry, clock: createTestClock() })).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(onRetry).not.toHaveBeenCalled()
  })

  it('passes attempt context and a signal to fn', async () => {
    const clock = createTestClock(1000)
    const fn = flaky(2, 'ok')
    const r = settle(retry(fn, { ...base, clock }))
    await clock.advance(200 + 400)
    expect(r.value).toBe('ok')
    const ctxs = fn.mock.calls.map(([c]) => c)
    expect(
      ctxs.map((c) => ({ attempt: c?.attempt, retriesLeft: c?.retriesLeft, elapsed: c?.elapsed })),
    ).toEqual([
      { attempt: 1, retriesLeft: 3, elapsed: 0 },
      { attempt: 2, retriesLeft: 2, elapsed: 200 },
      { attempt: 3, retriesLeft: 1, elapsed: 600 },
    ])
    expect(ctxs.every((c) => c?.signal instanceof AbortSignal)).toBe(true)
  })

  it('succeeds on the Nth attempt after the backoff delays', async () => {
    const clock = createTestClock()
    const onRetry = vi.fn<OnRetry>()
    const r = settle(retry(flaky(3, 'ok'), { ...base, clock, onRetry }))
    await clock.advance(200 + 400 + 799)
    expect(r.state).toBe('pending')
    await clock.advance(1)
    expect(r.value).toBe('ok')
    expect(onRetry.mock.calls.map(([e, c]) => [(e as Error).message, c])).toEqual([
      ['e1', { attempt: 1, retriesLeft: 3, elapsed: 0, delay: 200 }],
      ['e2', { attempt: 2, retriesLeft: 2, elapsed: 200, delay: 400 }],
      ['e3', { attempt: 3, retriesLeft: 1, elapsed: 600, delay: 800 }],
    ])
    expect(clock.timers).toBe(0)
  })

  it('rejects with RetryError holding every attempt once retries run out', async () => {
    const clock = createTestClock(5)
    const r = settle(retry(flaky(Infinity, 'never'), { ...base, retries: 2, clock }))
    await clock.advance(10_000)
    expect(r.error).toBeInstanceOf(RetryError)
    const err = r.error as RetryError
    expect(err.attempts).toHaveLength(3)
    expect(err.attempts.map((a) => [(a.error as Error).message, a.at])).toEqual([
      ['e1', 5],
      ['e2', 205],
      ['e3', 605],
    ])
    expect((err.cause as Error).message).toBe('e3')
    expect(clock.timers).toBe(0)
  })

  it('uses the defaults: 3 retries, 200 ms min delay, factor 2, full jitter', async () => {
    const clock = createTestClock()
    const onRetry = vi.fn<OnRetry>()
    const r = settle(retry(flaky(Infinity, 0), { clock, random: fixed, onRetry }))
    await clock.advance(10_000)
    expect((r.error as RetryError).attempts).toHaveLength(4)
    expect(onRetry.mock.calls.map(([, c]) => (c as { delay: number }).delay)).toEqual([
      100, 200, 400,
    ])
  })

  it('retries: 0 makes exactly one attempt', async () => {
    const r = settle(retry(flaky(1, 'ok'), { retries: 0, clock: createTestClock() }))
    await Promise.resolve()
    await new Promise((res) => setTimeout(res, 0))
    expect((r.error as RetryError).attempts).toHaveLength(1)
  })

  it('caps delays at maxDelay', async () => {
    const clock = createTestClock()
    const onRetry = vi.fn<OnRetry>()
    settle(retry(flaky(3, 'ok'), { ...base, maxDelay: 300, clock, onRetry }))
    await clock.advance(10_000)
    expect(onRetry.mock.calls.map(([, c]) => (c as { delay: number }).delay)).toEqual([
      200, 300, 300,
    ])
  })

  it('StopRetry stops immediately and rejects with it', async () => {
    const clock = createTestClock()
    const stop = new StopRetry('nope')
    const fn = flaky(Infinity, 'x', (n) => (n == 2 ? stop : new Error('e')))
    const r = settle(retry(fn, { ...base, clock }))
    await clock.advance(10_000)
    expect(r.error).toBe(stop)
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('rejects with the original error when shouldRetry says no, even asynchronously', async () => {
    const clock = createTestClock()
    const errors: unknown[] = []
    const shouldRetry = vi.fn<ShouldRetry>(async (err) => (err as Error).message != 'e2')
    const fn = flaky(Infinity, 'x', (n) => (errors[n] = new Error(`e${n}`)))
    const r = settle(retry(fn, { ...base, clock, shouldRetry }))
    await clock.advance(10_000)
    expect(fn).toHaveBeenCalledTimes(2)
    expect(r.error).toBe(errors[2])
    expect(r.error).not.toBeInstanceOf(RetryError)
    expect(shouldRetry.mock.calls[0]?.[1]).toEqual({ attempt: 1, retriesLeft: 3, elapsed: 0 })
  })

  it('rejects with the original error when shouldRetry declines the first attempt', async () => {
    const error = { status: 404 }
    const fn = flaky(Infinity, 'x', () => error)
    await expect(retry(fn, { shouldRetry: () => false, clock: createTestClock() })).rejects.toBe(
      error,
    )
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('does not consult shouldRetry after the last attempt', async () => {
    const shouldRetry = vi.fn<ShouldRetry>(() => true)
    const clock = createTestClock()
    settle(retry(flaky(Infinity, 'x'), { ...base, retries: 1, clock, shouldRetry }))
    await clock.advance(10_000)
    expect(shouldRetry).toHaveBeenCalledTimes(1)
  })

  it('rejects with an error thrown by shouldRetry or onRetry', async () => {
    const boom = new Error('boom')
    const clock = createTestClock()
    const a = settle(
      retry(flaky(1, 'x'), {
        clock,
        shouldRetry: () => {
          throw boom
        },
      }),
    )
    const b = settle(
      retry(flaky(1, 'x'), {
        clock,
        onRetry: () => {
          throw boom
        },
      }),
    )
    await clock.advance(10_000)
    expect(a.error).toBe(boom)
    expect(b.error).toBe(boom)
    expect(clock.timers).toBe(0)
  })

  describe('Retry-After', () => {
    it('in seconds takes priority over backoff', async () => {
      const clock = createTestClock()
      const onRetry = vi.fn<OnRetry>()
      const r = settle(
        retry(
          flaky(1, 'ok', () => response('2')),
          { ...base, clock, onRetry },
        ),
      )
      await clock.advance(1999)
      expect(r.state).toBe('pending')
      await clock.advance(1)
      expect(r.value).toBe('ok')
      expect(onRetry.mock.calls[0]?.[1]).toMatchObject({ delay: 2000 })
    })

    it('as an HTTP-date takes priority over backoff', async () => {
      const now = Date.parse('Wed, 21 Oct 2026 07:28:00 GMT')
      const clock = createTestClock(now)
      const onRetry = vi.fn<OnRetry>()
      settle(retry(flaky(1, 'ok', dateResponse), { ...base, clock, onRetry }))
      await clock.advance(5000)
      expect(onRetry.mock.calls[0]?.[1]).toMatchObject({ delay: 3000 })
    })

    it('a past HTTP-date retries at once', async () => {
      const clock = createTestClock(Date.parse('Wed, 21 Oct 2026 08:00:00 GMT'))
      const onRetry = vi.fn<OnRetry>()
      const r = settle(retry(flaky(1, 'ok', dateResponse), { ...base, clock, onRetry }))
      await clock.advance(0)
      expect(onRetry.mock.calls[0]?.[1]).toMatchObject({ delay: 0 })
      expect(r.value).toBe('ok')
    })

    it('is capped by maxDelay', async () => {
      const clock = createTestClock()
      const onRetry = vi.fn<OnRetry>()
      settle(
        retry(
          flaky(1, 'ok', () => response('3600')),
          { clock, maxDelay: 5000, onRetry },
        ),
      )
      await clock.advance(5000)
      expect(onRetry.mock.calls[0]?.[1]).toMatchObject({ delay: 5000 })
    })

    it('can be read by a custom retryAfter', async () => {
      const clock = createTestClock()
      const onRetry = vi.fn<OnRetry>()
      const retryAfter = vi.fn<() => number>(() => 1234)
      settle(retry(flaky(1, 'ok'), { clock, onRetry, retryAfter }))
      await clock.advance(5000)
      expect(onRetry.mock.calls[0]?.[1]).toMatchObject({ delay: 1234 })
      expect(retryAfter).toHaveBeenCalledWith(expect.any(Error))
    })
  })

  describe('timeouts', () => {
    it('attemptTimeout aborts a slow attempt and retries it', async () => {
      const clock = createTestClock()
      const signals: AbortSignal[] = []
      let calls = 0
      const r = settle(
        retry(
          ({ signal }) => {
            signals.push(signal)
            return ++calls == 1 ? never() : Promise.resolve('ok')
          },
          { ...base, attemptTimeout: 100, clock },
        ),
      )
      await clock.advance(100)
      expect(signals[0]?.aborted).toBe(true)
      expect(signals[0]?.reason).toBeInstanceOf(TimeoutError)
      await clock.advance(200)
      expect(r.value).toBe('ok')
      expect(clock.timers).toBe(0)
    })

    it('attempt timeouts are recorded as attempts', async () => {
      const clock = createTestClock()
      const r = settle(retry(() => never(), { ...base, retries: 1, attemptTimeout: 50, clock }))
      await clock.advance(10_000)
      const attempts = (r.error as RetryError).attempts
      expect(attempts).toHaveLength(2)
      expect(attempts.every((a) => a.error instanceof TimeoutError)).toBe(true)
    })

    it('totalTimeout interrupts the backoff pause with TimeoutError', async () => {
      const clock = createTestClock()
      const fn = flaky(Infinity, 'x')
      const r = settle(retry(fn, { ...base, minDelay: 1000, totalTimeout: 500, clock }))
      await clock.advance(499)
      expect(r.state).toBe('pending')
      await clock.advance(1)
      expect(r.error).toBeInstanceOf(TimeoutError)
      expect(fn).toHaveBeenCalledTimes(1)
      expect(clock.timers).toBe(0)
    })

    it('totalTimeout aborts the running attempt', async () => {
      const clock = createTestClock()
      let seen: AbortSignal | undefined
      const r = settle(
        retry(
          ({ signal }) => {
            seen = signal
            return never()
          },
          { totalTimeout: 300, clock },
        ),
      )
      await clock.advance(300)
      expect(seen?.aborted).toBe(true)
      expect(r.error).toBeInstanceOf(TimeoutError)
      expect(r.error).toBe(seen?.reason)
    })
  })

  describe('abort', () => {
    it('rejects with AbortError without calling fn when already aborted', async () => {
      const fn = flaky(0, 'x')
      const signal = AbortSignal.abort('why')
      const clock = createTestClock()
      await expect(retry(fn, { signal, clock })).rejects.toSatisfy(
        (e) => e instanceof AbortError && e.cause === 'why',
      )
      expect(fn).not.toHaveBeenCalled()
      expect(clock.timers).toBe(0)
    })

    it('aborts during an attempt and passes the abort to fn', async () => {
      const clock = createTestClock()
      const controller = new AbortController()
      let seen: AbortSignal | undefined
      const r = settle(
        retry(
          ({ signal }) => {
            seen = signal
            return never()
          },
          { signal: controller.signal, clock },
        ),
      )
      await clock.advance(10)
      controller.abort()
      await clock.advance(0)
      expect(seen?.aborted).toBe(true)
      expect(r.error).toBeInstanceOf(AbortError)
    })

    it('aborts during the backoff pause and clears its timer', async () => {
      const clock = createTestClock()
      const controller = new AbortController()
      const fn = flaky(Infinity, 'x')
      const r = settle(retry(fn, { ...base, signal: controller.signal, clock }))
      await clock.advance(100)
      expect(clock.timers).toBe(1)
      controller.abort()
      await clock.advance(0)
      expect(r.error).toBeInstanceOf(AbortError)
      expect(fn).toHaveBeenCalledTimes(1)
      expect(clock.timers).toBe(0)
    })

    it('aborts while an async shouldRetry is pending', async () => {
      const clock = createTestClock()
      const controller = new AbortController()
      const r = settle(
        retry(flaky(Infinity, 'x'), {
          signal: controller.signal,
          clock,
          shouldRetry: () => never(),
        }),
      )
      await clock.advance(0)
      controller.abort()
      await clock.advance(0)
      expect(r.error).toBeInstanceOf(AbortError)
    })

    it('does not retry an attempt that fails because of the abort', async () => {
      const clock = createTestClock()
      const controller = new AbortController()
      const shouldRetry = vi.fn<ShouldRetry>(() => true)
      const r = settle(
        retry(
          ({ signal }) =>
            new Promise((_, reject) =>
              signal.addEventListener('abort', () => reject(new Error('x'))),
            ),
          { signal: controller.signal, clock, shouldRetry },
        ),
      )
      await clock.advance(0)
      controller.abort()
      await clock.advance(1000)
      expect(r.error).toBeInstanceOf(AbortError)
      expect(shouldRetry).not.toHaveBeenCalled()
    })
  })

  it('works with the default clock and Math.random', async () => {
    await expect(retry(flaky(1, 'ok'), { minDelay: 1 })).resolves.toBe('ok')
  })

  it('property: attempts never exceed retries + 1 and delays stay within [0, maxDelay]', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 10 }),
        fc.constantFrom('full', 'equal', 'decorrelated', 'none' as const),
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 2000 }),
        async (retries, failures, jitter, minDelay, maxDelay) => {
          const delays: number[] = []
          const fn = flaky(failures, 'ok')
          const result = await retry(fn, {
            retries,
            jitter,
            minDelay,
            maxDelay,
            clock: createInstantClock(),
            onRetry: (_, c) => delays.push(c.delay),
          }).catch((e: unknown) => e)
          expect(fn).toHaveBeenCalledTimes(Math.min(failures, retries) + 1)
          expect(result instanceof RetryError ? result.attempts.length : result).toBe(
            failures > retries ? retries + 1 : 'ok',
          )
          for (const d of delays) {
            expect(d).toBeGreaterThanOrEqual(0)
            expect(d).toBeLessThanOrEqual(maxDelay)
          }
        },
      ),
    )
  })
})

describe('retryable', () => {
  it('wraps a function, keeping its arguments and retrying each call', async () => {
    const clock = createTestClock()
    let n = 0
    const add = async (a: number, b: string) => {
      if (++n < 2) throw new Error('flaky')
      return `${a}${b}`
    }
    const wrapped = retryable(add, { ...base, clock })
    expectTypeOf(wrapped).toEqualTypeOf<(a: number, b: string) => Promise<string>>()
    const r = settle(wrapped(1, 'x'))
    await clock.advance(200)
    expect(r.value).toBe('1x')
  })

  it('infers types for retry', () => {
    expectTypeOf(retry(async () => 1)).toEqualTypeOf<Promise<number>>()
    expectTypeOf<Parameters<typeof retry<number>>[0]>()
      .parameter(0)
      .toEqualTypeOf<AttemptContext & { signal: AbortSignal }>()
  })
})

interface NodeLikeProcess {
  on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
}

describe('reliability', () => {
  it('leaves no abort listeners on a long-lived signal after 10 000 operations', async () => {
    const proto = EventTarget.prototype
    const add = proto.addEventListener
    const remove = proto.removeEventListener
    const controller = new AbortController()
    const signal = controller.signal
    let balance = 0
    let added = 0
    signal.addEventListener = function (this: AbortSignal, ...args: Parameters<typeof add>) {
      balance += 1
      added += 1
      return add.apply(this, args)
    }
    signal.removeEventListener = function (this: AbortSignal, ...args: Parameters<typeof add>) {
      balance -= 1
      return remove.apply(this, args)
    }
    const clock = createInstantClock()
    for (let i = 0; i < 10_000; i++) {
      // oxlint-disable-next-line no-await-in-loop -- sequential on purpose
      await retry(flaky(i % 3, i), { signal, clock, shouldRetry: async () => true })
    }
    expect(added).toBe(10_000)
    expect(balance).toBe(0)
    // 10 000 sequential retries: counts listeners, not time, so a loaded machine must not fail it.
  }, 30_000)

  it('produces no unhandled rejections on any cancellation path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (globalThis as unknown as { process: NodeLikeProcess }).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      const ctrls = Array.from({ length: 4 }, () => new AbortController())
      const late = () =>
        new Promise((_, reject) => clock.setTimeout(() => reject(new Error('late')), 5000))
      const runs = [
        retry(late, { signal: ctrls[0]!.signal, clock }),
        retry(late, { attemptTimeout: 10, retries: 1, clock }),
        retry(late, { totalTimeout: 10, clock }),
        retry(flaky(Infinity, 0), { signal: ctrls[1]!.signal, clock }),
        retryable(late, { signal: ctrls[2]!.signal, clock })(),
        retry(late, { signal: AbortSignal.abort(), clock }),
      ].map((p) => p.catch((e: unknown) => e))
      await clock.advance(5)
      for (const c of ctrls) c.abort()
      await clock.advance(10_000)
      await Promise.all(runs)
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})
