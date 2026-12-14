import * as fc from 'fast-check'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { AbortError, QueueClearedError } from '../src/core/errors'
import {
  createLimiter,
  tokenBucket,
  type LimiterOptions,
  type RateStrategy,
  type TokenBucketOptions,
} from '../src/limiter'
import * as root from '../src/index'
import { createTestClock, flush, settle, type TestClock } from './helpers/clock'

/** Queues `n` instant tasks and records the clock time each one starts at. */
function starts(
  limiter: ReturnType<typeof createLimiter>,
  clock: TestClock,
  n: number,
  opts: { priority?: number; signal?: AbortSignal }[] = [],
) {
  const at: number[] = []
  const results = Array.from({ length: n }, (_, i) =>
    settle(
      limiter.run(async () => {
        at.push(clock.now())
        return i
      }, opts[i]),
    ),
  )
  return { at, results }
}

describe('tokenBucket: refill', () => {
  it('starts a full bucket at once, then one task per 1000 / refillPerSec ms', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({ rate: tokenBucket({ capacity: 3, refillPerSec: 2 }), clock })
    const { at } = starts(limiter, clock, 6)
    expect(at).toEqual([0, 0, 0])
    await clock.advance(499)
    expect(at).toEqual([0, 0, 0])
    await clock.advance(1)
    expect(at).toEqual([0, 0, 0, 500])
    await clock.advance(1000)
    expect(at).toEqual([0, 0, 0, 500, 1000, 1500])
    expect(clock.timers).toBe(0)
  })

  it('refills continuously: a fraction of a token is kept between starts', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({
      rate: tokenBucket({ capacity: 1, refillPerSec: 4, initial: 0 }),
      clock,
    })
    await clock.advance(100) // 0.4 tokens
    const { at } = starts(limiter, clock, 2)
    expect(at).toEqual([])
    await clock.advance(150)
    expect(at).toEqual([250])
    await clock.advance(250)
    expect(at).toEqual([250, 500])
  })

  it('schedules a waiting task for the exact moment the next token is available', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({
      rate: tokenBucket({ capacity: 1, refillPerSec: 3, initial: 0 }),
      clock,
    })
    const fired: number[] = []
    const setTimeout = clock.setTimeout.bind(clock)
    clock.setTimeout = (fn, ms) => (fired.push(ms), setTimeout(fn, ms))
    const { at } = starts(limiter, clock, 3)
    await clock.runAll()
    expect(at).toEqual([1000 / 3, 2000 / 3, 1000].map((t) => expect.closeTo(t, 9)))
    // One timer per token, no polling.
    expect(fired).toHaveLength(3)
  })

  it('never refills above capacity, however long it idles', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({ rate: tokenBucket({ capacity: 2, refillPerSec: 10 }), clock })
    await clock.advance(60_000)
    const { at } = starts(limiter, clock, 3)
    expect(at).toEqual([60_000, 60_000])
    await clock.advance(100)
    expect(at).toEqual([60_000, 60_000, 60_100])
  })

  it('`initial` sets the tokens at limiter creation; refill starts then', async () => {
    const clock = createTestClock()
    const rate = tokenBucket({ capacity: 5, refillPerSec: 1, initial: 1 })
    const limiter = createLimiter({ rate, clock })
    const first = starts(limiter, clock, 2)
    expect(first.at).toEqual([0])
    await clock.advance(1000)
    expect(first.at).toEqual([0, 1000])
    // A limiter created later starts with `initial` tokens at its own creation.
    await clock.advance(3000)
    const late = createLimiter({ rate, clock })
    expect(starts(late, clock, 2).at).toEqual([4000])
    // The first limiter refilled 3 tokens meanwhile.
    expect(starts(limiter, clock, 4).at).toEqual([4000, 4000, 4000])
  })

  it('`initial: 0` makes the first task wait for one token', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({
      rate: tokenBucket({ capacity: 2, refillPerSec: 1, initial: 0 }),
      clock,
    })
    const { at } = starts(limiter, clock, 1)
    expect(at).toEqual([])
    await clock.advance(1000)
    expect(at).toEqual([1000])
  })

  it('uses the time of the limiter clock (not the global one)', async () => {
    const clock = createTestClock(1_000_000)
    const limiter = createLimiter({ rate: tokenBucket({ capacity: 1, refillPerSec: 1 }), clock })
    const { at } = starts(limiter, clock, 2)
    await clock.advance(1000)
    expect(at).toEqual([1_000_000, 1_001_000])
  })
})

describe('tokenBucket: a spec, not shared state', () => {
  it('gives every limiter its own bucket', async () => {
    const clock = createTestClock()
    const rate = tokenBucket({ capacity: 2, refillPerSec: 1 })
    const a = createLimiter({ rate, clock })
    const b = createLimiter({ rate, clock })
    expect(starts(a, clock, 3).at).toEqual([0, 0])
    expect(starts(b, clock, 3).at).toEqual([0, 0])
    await clock.advance(1000)
  })
})

describe('tokenBucket: with the limiter', () => {
  it('combines with concurrency: a task that waits for a slot does not waste tokens', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({
      concurrency: 1,
      rate: tokenBucket({ capacity: 2, refillPerSec: 1 }),
      clock,
    })
    let release!: () => void
    const at: number[] = []
    const first = limiter.run(
      () =>
        new Promise<void>((resolve) => {
          at.push(clock.now())
          release = resolve
        }),
    )
    const rest = starts(limiter, clock, 2)
    await clock.advance(5000)
    release()
    await first
    await flush()
    // The bucket refilled to 2 while the slot was taken: both start one after the other.
    expect(rest.at).toEqual([5000, 5000])
    expect(at).toEqual([0])
  })

  it('keeps priority order among tasks that wait for tokens', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({
      rate: tokenBucket({ capacity: 1, refillPerSec: 1, initial: 0 }),
      clock,
    })
    const order: string[] = []
    const go = (name: string, priority: number) =>
      limiter.run(async () => void order.push(name), { priority })
    const all = Promise.all([go('low', 0), go('high', 5), go('mid', 1)])
    await clock.advance(3000)
    await all
    expect(order).toEqual(['high', 'mid', 'low'])
  })

  it('respects pause: a paused limiter takes no tokens', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({
      rate: tokenBucket({ capacity: 2, refillPerSec: 1 }),
      autoStart: false,
      clock,
    })
    const { at } = starts(limiter, clock, 3)
    await clock.advance(10_000)
    expect(at).toEqual([])
    limiter.resume()
    expect(at).toEqual([10_000, 10_000])
    await clock.advance(1000)
    expect(at).toEqual([10_000, 10_000, 11_000])
  })

  it('a task aborted while it waits for a token leaves the queue and takes no token', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({ rate: tokenBucket({ capacity: 1, refillPerSec: 1 }), clock })
    const c = new AbortController()
    const run = starts(limiter, clock, 3, [{}, { signal: c.signal }, {}])
    expect(run.at).toEqual([0])
    c.abort()
    await flush()
    expect(run.results[1]!.error).toBeInstanceOf(AbortError)
    expect(limiter.size).toBe(1)
    await clock.advance(1000)
    expect(run.at).toEqual([0, 1000])
    expect(run.results[2]!.value).toBe(2)
  })

  it('an already aborted signal never starts work and takes no token', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({ rate: tokenBucket({ capacity: 1, refillPerSec: 1 }), clock })
    let called = false
    const aborted = settle(
      limiter.run(
        async () => {
          called = true
        },
        { signal: AbortSignal.abort() },
      ),
    )
    const { at } = starts(limiter, clock, 1)
    await flush()
    expect(aborted.error).toBeInstanceOf(AbortError)
    expect(called).toBe(false)
    expect(at).toEqual([0])
  })

  it('clear() while tasks wait for tokens: the pending timer fires harmlessly', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({ rate: tokenBucket({ capacity: 1, refillPerSec: 1 }), clock })
    const run = starts(limiter, clock, 3)
    limiter.clear('stop')
    await flush()
    expect(run.results[1]!.error).toBeInstanceOf(QueueClearedError)
    expect(run.results[2]!.error).toBeInstanceOf(QueueClearedError)
    await clock.runAll()
    expect(clock.timers).toBe(0)
    // The cleared tasks took no tokens: the next one starts once the first token refills.
    const next = starts(limiter, clock, 1)
    expect(next.at).toEqual([1000])
  })

  it('leaves no abort listeners and no unhandled rejections on any cancellation path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (
      globalThis as unknown as {
        process: {
          on(e: string, f: typeof onUnhandled): void
          off(e: string, f: typeof onUnhandled): void
        }
      }
    ).process
    proc.on('unhandledRejection', onUnhandled)
    const add = EventTarget.prototype.addEventListener
    const remove = EventTarget.prototype.removeEventListener
    let balance = 0
    const counted = () => {
      const c = new AbortController()
      c.signal.addEventListener = function (this: AbortSignal, ...args: Parameters<typeof add>) {
        balance += 1
        return add.apply(this, args)
      }
      c.signal.removeEventListener = function (this: AbortSignal, ...args: Parameters<typeof add>) {
        balance -= 1
        return remove.apply(this, args)
      }
      return c
    }
    try {
      const clock = createTestClock()
      const limiter = createLimiter({
        concurrency: 1,
        rate: tokenBucket({ capacity: 1, refillPerSec: 10 }),
        clock,
      })
      const late = () =>
        new Promise<never>((_, reject) => clock.setTimeout(() => reject(new Error('late')), 50))
      const ctrls = Array.from({ length: 4 }, counted)
      const runs = [
        limiter.run(late, { signal: ctrls[0]!.signal }), // aborted while running
        limiter.run(late, { signal: ctrls[1]!.signal }), // aborted while waiting for a token
        limiter.run(late, { signal: AbortSignal.abort() }), // aborted before queueing
        limiter.run(late), // cleared
        limiter.run(late, { signal: ctrls[2]!.signal }), // cleared, then aborted
        limiter.run(late, { signal: ctrls[3]!.signal }), // settles normally later
      ].map((p) => p.catch((e: unknown) => e))
      await clock.advance(1)
      ctrls[0]!.abort()
      ctrls[1]!.abort()
      limiter.clear()
      ctrls[2]!.abort()
      const last = limiter.run(late, { signal: ctrls[3]!.signal }).catch((e: unknown) => e)
      await clock.advance(1000)
      await Promise.all([...runs, last])
      await limiter.onIdle()
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
      expect(balance).toBe(0)
      expect(clock.timers).toBe(0)
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})

describe('tokenBucket: validation', () => {
  it('rejects invalid options with RangeError', () => {
    for (const opts of [
      { capacity: 0, refillPerSec: 1 },
      { capacity: 1.5, refillPerSec: 1 },
      { capacity: Infinity, refillPerSec: 1 },
      { capacity: Number.NaN, refillPerSec: 1 },
      { capacity: 1, refillPerSec: 0 },
      { capacity: 1, refillPerSec: -1 },
      { capacity: 1, refillPerSec: Infinity },
      { capacity: 1, refillPerSec: Number.NaN },
      { capacity: 2, refillPerSec: 1, initial: -1 },
      { capacity: 2, refillPerSec: 1, initial: 3 },
      { capacity: 2, refillPerSec: 1, initial: Number.NaN },
    ]) {
      expect(() => tokenBucket(opts)).toThrow(RangeError)
    }
    expect(() => tokenBucket({ capacity: 1, refillPerSec: 0 })).toThrow('Invalid refillPerSec')
  })

  it('accepts fractional refill rates and initial tokens', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({
      rate: tokenBucket({ capacity: 2, refillPerSec: 0.5, initial: 1.5 }),
      clock,
    })
    const { at } = starts(limiter, clock, 3)
    expect(at).toEqual([0])
    await clock.advance(1000)
    expect(at).toEqual([0, 1000])
    await clock.advance(2000)
    expect(at).toEqual([0, 1000, 3000])
  })
})

describe('tokenBucket: exports', () => {
  it('is exported from promisepilot/limiter and re-exported from the root entry', () => {
    expect(root.tokenBucket).toBe(tokenBucket)
    expectTypeOf<root.RateStrategy>().toEqualTypeOf<RateStrategy>()
    expectTypeOf<root.TokenBucketOptions>().toEqualTypeOf<TokenBucketOptions>()
  })
})

describe('tokenBucket: types', () => {
  it('returns a RateStrategy that createLimiter accepts', () => {
    const rate = tokenBucket({ capacity: 10, refillPerSec: 2 })
    expectTypeOf(rate).toEqualTypeOf<RateStrategy>()
    expectTypeOf(rate).toExtend<NonNullable<LimiterOptions['rate']>>()
    expectTypeOf<{ limit: number; interval: number }>().toExtend<
      NonNullable<LimiterOptions['rate']>
    >()
    expectTypeOf(tokenBucket)
      .parameter(0)
      .toEqualTypeOf<{ capacity: number; refillPerSec: number; initial?: number }>()
  })
})

describe('tokenBucket: properties', () => {
  it('in any window of length t, starts ≤ capacity + refillPerSec·t; tasks start as soon as allowed', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 5 }),
        fc.oneof(fc.integer({ min: 1, max: 20 }), fc.double({ min: 0.1, max: 50, noNaN: true })),
        fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
        fc.array(fc.integer({ min: 0, max: 3000 }), { maxLength: 30 }),
        async (capacity, refillPerSec, initialShare, arrivals) => {
          const clock = createTestClock()
          const initial = initialShare === undefined ? undefined : initialShare * capacity
          const limiter = createLimiter({
            rate: tokenBucket({
              capacity,
              refillPerSec,
              ...(initial !== undefined && { initial }),
            }),
            clock,
          })
          const at: number[] = []
          for (const t of arrivals) {
            clock.setTimeout(() => void limiter.run(async () => void at.push(clock.now())), t)
          }
          await clock.runAll()
          expect(at).toHaveLength(arrivals.length)
          // Every window [at[i], at[j]] of length t holds j - i + 1 starts.
          const eps = 1e-9
          for (let i = 0; i < at.length; i++) {
            for (let j = i; j < at.length; j++) {
              const t = at[j]! - at[i]!
              expect(j - i + 1).toBeLessThanOrEqual(capacity + (refillPerSec * t) / 1000 + eps)
            }
          }
          // Starts from limiter creation: the bucket began with `initial` tokens.
          const first = initial ?? capacity
          for (let j = 0; j < at.length; j++) {
            expect(j + 1).toBeLessThanOrEqual(first + (refillPerSec * at[j]!) / 1000 + eps)
          }
          expect(limiter.size + limiter.pending).toBe(0)
          expect(clock.timers).toBe(0)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('idle refill never exceeds capacity', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 5 }),
        fc.double({ min: 0.1, max: 50, noNaN: true }),
        fc.array(fc.integer({ min: 0, max: 2000 }), { maxLength: 15 }),
        fc.integer({ min: 0, max: 100_000 }),
        async (capacity, refillPerSec, arrivals, idle) => {
          const clock = createTestClock()
          const limiter = createLimiter({ rate: tokenBucket({ capacity, refillPerSec }), clock })
          for (const t of arrivals) clock.setTimeout(() => void limiter.run(async () => {}), t)
          await clock.runAll()
          await clock.advance(idle)
          const burst = starts(limiter, clock, capacity + 1)
          expect(burst.at.length).toBeLessThanOrEqual(capacity)
          limiter.clear()
          await clock.runAll()
        },
      ),
      { numRuns: 200 },
    )
  })
})
