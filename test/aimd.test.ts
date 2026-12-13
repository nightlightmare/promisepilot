import * as fc from 'fast-check'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { AbortError } from '../src/core/errors'
import {
  aimd,
  createKeyedLimiter,
  createLimiter,
  type AimdOptions,
  type ConcurrencyStrategy,
  type Limiter,
  type LimiterOptions,
} from '../src/limiter'
import * as root from '../src/index'
import { createTestClock, flush, settle, type TestClock } from './helpers/clock'
import { deferred, type Deferred } from './helpers/deferred'

const slowDown = (err: unknown) => (err as Error).message == 'slow down'

const overload = (status = 429) => Object.assign(new Error(`HTTP ${status}`), { status })

/** Runs `n` tasks on `limiter` that the test settles by hand; returns their deferreds in start order. */
function hold(limiter: Limiter, n: number) {
  const started: Deferred<number>[] = []
  const runs = Array.from({ length: n }, () =>
    settle(
      limiter.run(() => {
        const d = deferred<number>()
        started.push(d)
        return d.promise
      }),
    ),
  )
  return { started, runs }
}

/** Runs `n` tasks that all succeed at once and waits until they are done. */
async function succeed(limiter: Limiter, n: number) {
  await Promise.all(Array.from({ length: n }, () => limiter.run(async () => 1)))
}

describe('aimd: additive increase', () => {
  it('starts at min (1) by default and grows by one per full round of successes', async () => {
    const limiter = createLimiter({ concurrency: aimd() })
    expect(limiter.concurrency).toBe(1)
    await succeed(limiter, 1)
    expect(limiter.concurrency).toBe(2)
    await succeed(limiter, 1)
    expect(limiter.concurrency).toBe(2)
    await succeed(limiter, 1)
    expect(limiter.concurrency).toBe(3)
    await succeed(limiter, 3)
    expect(limiter.concurrency).toBe(4)
  })

  it('adds 1 / current per success, exactly: n rounds of current successes add n', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 3, max: 1000 }) })
    // 3 + 4 + 5 + ... + 12 successes take the limit from 3 to 13.
    let total = 0
    for (let c = 3; c < 13; c++) total += c
    await succeed(limiter, total - 1)
    expect(limiter.concurrency).toBe(12)
    await succeed(limiter, 1)
    expect(limiter.concurrency).toBe(13)
  })

  it('never grows above max', async () => {
    const limiter = createLimiter({ concurrency: aimd({ min: 2, max: 3 }) })
    expect(limiter.concurrency).toBe(2)
    await succeed(limiter, 50)
    expect(limiter.concurrency).toBe(3)
  })

  it('starts queued tasks at once when the limit grows', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 2 }) })
    const { started } = hold(limiter, 5)
    expect(started).toHaveLength(2)
    started[0]!.resolve(0)
    await flush()
    // One success out of 2: the limit is still 2, so one more task starts.
    expect(limiter.concurrency).toBe(2)
    expect(started).toHaveLength(3)
    started[1]!.resolve(1)
    await flush()
    // Two successes: the limit is 3 and three tasks run.
    expect(limiter.concurrency).toBe(3)
    expect(limiter.pending).toBe(3)
    expect(started).toHaveLength(5)
  })
})

describe('aimd: multiplicative decrease', () => {
  it('sets the limit to max(min, floor(current · decrease)) on an overload error', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 9, max: 9 }) })
    const fail = (status: number) => limiter.run(() => Promise.reject(overload(status)))
    await expect(fail(429)).rejects.toMatchObject({ status: 429 })
    expect(limiter.concurrency).toBe(4)
    await expect(fail(503)).rejects.toMatchObject({ status: 503 })
    expect(limiter.concurrency).toBe(2)
    await expect(fail(429)).rejects.toThrow('HTTP 429')
    expect(limiter.concurrency).toBe(1)
    await expect(fail(429)).rejects.toThrow('HTTP 429')
    expect(limiter.concurrency).toBe(1)
  })

  it('uses the decrease factor and never goes below min', async () => {
    const limiter = createLimiter({ concurrency: aimd({ min: 3, initial: 10, decrease: 0.7 }) })
    await limiter.run(() => Promise.reject(overload())).catch(() => {})
    expect(limiter.concurrency).toBe(7)
    await limiter.run(() => Promise.reject(overload())).catch(() => {})
    expect(limiter.concurrency).toBe(4)
    await limiter.run(() => Promise.reject(overload())).catch(() => {})
    expect(limiter.concurrency).toBe(3)
  })

  it('decrease: 0 drops straight to min', async () => {
    const limiter = createLimiter({ concurrency: aimd({ min: 2, initial: 20, decrease: 0 }) })
    await limiter.run(() => Promise.reject(overload())).catch(() => {})
    expect(limiter.concurrency).toBe(2)
  })

  it('a burst of N concurrent overload errors decreases once', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 16, max: 16 }) })
    const { started, runs } = hold(limiter, 16)
    expect(started).toHaveLength(16)
    for (const d of started) d.reject(overload())
    await flush()
    expect(runs.every((r) => r.state == 'rejected')).toBe(true)
    expect(limiter.concurrency).toBe(8)
  })

  it('a burst spread over time still decreases once per in-flight generation', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 8, max: 8 }) })
    const first = hold(limiter, 8)
    first.started[0]!.reject(overload())
    await flush()
    expect(limiter.concurrency).toBe(4)
    // Tasks queued after the decrease start only when fewer than 4 run.
    const second = hold(limiter, 4)
    expect(second.started).toHaveLength(0)
    // The rest of the first generation fails: no further decrease.
    for (const d of first.started.slice(1, 5)) d.reject(overload())
    await flush()
    expect(limiter.concurrency).toBe(4)
    // 3 old tasks still run, so one task of the new generation starts.
    expect(second.started).toHaveLength(1)
    // A task started after the decrease can decrease again.
    second.started[0]!.reject(overload())
    await flush()
    expect(limiter.concurrency).toBe(2)
    for (const d of first.started.slice(5)) d.reject(overload())
    await flush()
    expect(limiter.concurrency).toBe(2)
  })

  it('a success in between does not let an old failure decrease again', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 4, max: 4 }) })
    const { started } = hold(limiter, 4)
    started[0]!.reject(overload())
    await flush()
    expect(limiter.concurrency).toBe(2)
    started[1]!.resolve(1)
    started[2]!.reject(overload())
    await flush()
    expect(limiter.concurrency).toBe(2)
  })

  it('a decrease restarts the round: the next increase needs `current` new successes', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 4 }) })
    await succeed(limiter, 3)
    await limiter.run(() => Promise.reject(overload())).catch(() => {})
    expect(limiter.concurrency).toBe(2)
    await succeed(limiter, 1)
    expect(limiter.concurrency).toBe(2)
    await succeed(limiter, 1)
    expect(limiter.concurrency).toBe(3)
  })
})

describe('aimd: other outcomes', () => {
  it('non-overload errors do not change the limit or count as successes', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 2 }) })
    await succeed(limiter, 1)
    for (const err of [new Error('boom'), overload(500), null, 'x', { status: '429' }]) {
      // oxlint-disable-next-line no-await-in-loop -- one task at a time
      await expect(limiter.run(() => Promise.reject(err))).rejects.toBe(err)
    }
    await expect(
      limiter.run(() => {
        throw new TypeError('sync')
      }),
    ).rejects.toThrow('sync')
    expect(limiter.concurrency).toBe(2)
    await succeed(limiter, 1)
    expect(limiter.concurrency).toBe(3)
  })

  it('detects the status like retryOn.status: status, statusCode or response.status', async () => {
    for (const err of [{ status: 503 }, { statusCode: 429 }, { response: { status: 429 } }]) {
      const limiter = createLimiter({ concurrency: aimd({ initial: 4 }) })
      // oxlint-disable-next-line no-await-in-loop -- one limiter at a time
      await expect(limiter.run(() => Promise.reject(err))).rejects.toBe(err)
      expect(limiter.concurrency).toBe(2)
    }
  })

  it('uses a custom isOverload', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 4, isOverload: slowDown }) })
    await limiter.run(() => Promise.reject(overload())).catch(() => {})
    expect(limiter.concurrency).toBe(4)
    await limiter.run(() => Promise.reject(new Error('slow down'))).catch(() => {})
    expect(limiter.concurrency).toBe(2)
  })

  it('a throwing isOverload counts as overload and rejects the task with its own error', async () => {
    const thrown = new Error('predicate')
    const limiter = createLimiter({
      concurrency: aimd({
        initial: 4,
        isOverload: () => {
          throw thrown
        },
      }),
    })
    await expect(limiter.run(() => Promise.reject(new Error('task')))).rejects.toBe(thrown)
    expect(limiter.concurrency).toBe(2)
    // Successes do not call it.
    await expect(limiter.run(async () => 'ok')).resolves.toBe('ok')
  })

  it('keeps results and errors of tasks unchanged', async () => {
    const limiter = createLimiter({ concurrency: aimd() })
    const err = overload()
    await expect(limiter.run(async () => 42)).resolves.toBe(42)
    await expect(limiter.run(() => Promise.reject(err))).rejects.toBe(err)
    await expect(limiter.wrap(async (a: number, b: number) => a + b)(1, 2)).resolves.toBe(3)
  })
})

describe('aimd: the limiter', () => {
  it('has a readonly concurrency getter on every limiter', async () => {
    expect(createLimiter().concurrency).toBe(Infinity)
    const fixed = createLimiter({ concurrency: 3 })
    expect(fixed.concurrency).toBe(3)
    fixed.setConcurrency(5)
    expect(fixed.concurrency).toBe(5)
    expectTypeOf<Limiter>().toHaveProperty('concurrency').toEqualTypeOf<number>()
    const assign = () => {
      // @ts-expect-error -- readonly
      fixed.concurrency = 1
    }
    expect(assign).toThrow(TypeError)
  })

  it('setConcurrency switches an AIMD limiter back to a fixed limit', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 4 }) })
    const { started } = hold(limiter, 6)
    expect(started).toHaveLength(4)
    limiter.setConcurrency(10)
    expect(limiter.concurrency).toBe(10)
    expect(started).toHaveLength(6)
    // Tasks started under AIMD no longer change the limit when they settle.
    started[0]!.reject(overload())
    for (const d of started.slice(1)) d.resolve(1)
    await flush()
    expect(limiter.concurrency).toBe(10)
    await limiter.run(() => Promise.reject(overload())).catch(() => {})
    await succeed(limiter, 30)
    expect(limiter.concurrency).toBe(10)
  })

  it('never runs more tasks than the current limit allows when they start', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 4, max: 6 }) })
    let running = 0
    let worst = 0
    const runs = Array.from({ length: 200 }, (_, i) =>
      limiter
        .run(async () => {
          worst = Math.max(worst, ++running - limiter.concurrency)
          await flush()
          running--
          if (i % 7 == 0) throw overload()
        })
        .catch(() => {}),
    )
    await Promise.all(runs)
    expect(worst).toBeLessThanOrEqual(0)
  })

  it('works with pause, resume, priorities and onIdle', async () => {
    const limiter = createLimiter({ concurrency: aimd(), autoStart: false })
    const order: number[] = []
    const runs = [0, 5, 1].map((p) => limiter.run(async () => void order.push(p), { priority: p }))
    expect(limiter.size).toBe(3)
    limiter.resume()
    await Promise.all(runs)
    await limiter.onIdle()
    expect(order).toEqual([5, 1, 0])
    // 1 success takes 1 → 2, 2 more take 2 → 3.
    expect(limiter.concurrency).toBe(3)
  })
})

describe('aimd: a spec, not shared state', () => {
  it('gives every limiter its own state', async () => {
    const spec = aimd({ initial: 4 })
    const a = createLimiter({ concurrency: spec })
    const b = createLimiter({ concurrency: spec })
    await a.run(() => Promise.reject(overload())).catch(() => {})
    expect(a.concurrency).toBe(2)
    expect(b.concurrency).toBe(4)
    await succeed(b, 4)
    expect(b.concurrency).toBe(5)
    expect(a.concurrency).toBe(2)
    expect(createLimiter({ concurrency: spec }).concurrency).toBe(4)
  })

  it('gives every key of a keyed limiter its own state', async () => {
    const keyed = createKeyedLimiter({ concurrency: aimd({ initial: 4 }) })
    await keyed.run('a', () => Promise.reject(overload())).catch(() => {})
    await keyed.run('b', async () => 1)
    expect(keyed.get('a').concurrency).toBe(2)
    expect(keyed.get('b').concurrency).toBe(4)
    // A dropped key starts again from `initial`.
    keyed.delete('a')
    expect(keyed.get('a').concurrency).toBe(4)
  })
})

describe('aimd: cancellation', () => {
  it('an already aborted signal never starts work nor changes the limit', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 4 }) })
    let calls = 0
    const reason = new Error('stop')
    await expect(
      limiter.run(async () => void calls++, { signal: AbortSignal.abort(reason) }),
    ).rejects.toBeInstanceOf(AbortError)
    expect(calls).toBe(0)
    expect(limiter.concurrency).toBe(4)
  })

  it('a task aborted while running keeps its slot, and its own outcome is what counts', async () => {
    const limiter = createLimiter({ concurrency: aimd({ initial: 2 }) })
    const c = new AbortController()
    const d = deferred<number>()
    const run = settle(limiter.run(() => d.promise, { signal: c.signal }))
    c.abort()
    await flush()
    expect(run.error).toBeInstanceOf(AbortError)
    expect(limiter.pending).toBe(1)
    expect(limiter.concurrency).toBe(2)
    d.reject(overload())
    await flush()
    expect(limiter.pending).toBe(0)
    expect(limiter.concurrency).toBe(1)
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
      const limiter = createLimiter({ concurrency: aimd({ initial: 2 }), clock })
      const late = (err: unknown) => () =>
        new Promise<never>((_, reject) => clock.setTimeout(() => reject(err), 50))
      const ctrls = Array.from({ length: 5 }, counted)
      const runs = [
        limiter.run(late(overload()), { signal: ctrls[0]!.signal }), // aborted while running
        limiter.run(late(new Error('x')), { signal: ctrls[1]!.signal }), // runs, settles normally
        limiter.run(late(overload()), { signal: ctrls[2]!.signal }), // aborted while queued
        limiter.run(late(overload()), { signal: AbortSignal.abort() }), // aborted before queueing
        limiter.run(late(overload())), // cleared
        limiter.run(late(overload()), { signal: ctrls[3]!.signal }), // cleared, then aborted
      ].map((p) => p.catch((e: unknown) => e))
      await clock.advance(1)
      ctrls[0]!.abort()
      ctrls[2]!.abort()
      limiter.clear()
      ctrls[3]!.abort()
      const last = limiter.run(late(overload()), { signal: ctrls[4]!.signal }).catch((e) => e)
      await clock.runAll()
      await Promise.all([...runs, last])
      await limiter.onIdle()
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
      expect(balance).toBe(0)
      expect(clock.timers).toBe(0)
      // Only the two tasks that ran first and the last one could decrease: 2 → 1 once.
      expect(limiter.concurrency).toBe(1)
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})

/**
 * A simulated backend with a hidden capacity: a request that starts while `capacity` requests are
 * already in flight fails with 429 at once; others take `ms` on the manual clock and succeed.
 */
function backend(clock: TestClock, capacity: number, ms = 10) {
  let inFlight = 0
  let overloads = 0
  return {
    get overloads() {
      return overloads
    },
    call: () => {
      if (inFlight >= capacity) {
        overloads++
        return Promise.reject(overload())
      }
      inFlight++
      return new Promise<void>((resolve) =>
        clock.setTimeout(() => {
          inFlight--
          resolve()
        }, ms),
      )
    },
  }
}

describe('aimd: convergence', () => {
  it.each([3, 10, 25])(
    'converges to and oscillates around a hidden capacity of %i',
    async (capacity) => {
      const clock = createTestClock()
      const server = backend(clock, capacity)
      const limiter = createLimiter({ concurrency: aimd({ max: 64 }), clock })
      const limits: number[] = []
      const total = 2000
      let done = 0
      const runs: Promise<unknown>[] = []
      for (let i = 0; i < total; i++) {
        runs.push(
          limiter
            .run(server.call)
            .catch(() => {})
            .finally(() => {
              done++
              limits.push(limiter.concurrency)
            }),
        )
      }
      // oxlint-disable-next-line no-unmodified-loop-condition, no-await-in-loop -- tasks bump `done`
      while (done < total) await clock.runAll()
      await Promise.all(runs)
      // Steady state: the last half of the run.
      const steady = limits.slice(total / 2)
      const top = Math.max(...steady)
      const bottom = Math.min(...steady)
      // It probes one above the capacity, then halves: it never runs away nor collapses to min.
      expect(top).toBe(capacity + 1)
      expect(bottom).toBeGreaterThanOrEqual(Math.floor((capacity + 1) / 2))
      const mean = steady.reduce((a, b) => a + b, 0) / steady.length
      expect(mean).toBeGreaterThan(capacity / 2)
      expect(mean).toBeLessThanOrEqual(capacity + 1)
      // About one overload per probe, not one per request: a probe cycle climbs back from
      // about half the capacity, one success per step at least.
      const decreases = limits.filter((l, i) => i > 0 && l < limits[i - 1]!).length
      expect(decreases).toBeGreaterThan(0)
      expect(server.overloads).toBeLessThanOrEqual(2 * decreases)
      expect(server.overloads).toBeLessThan(total / (Math.floor((capacity + 1) / 2) + 1))
      expect(limiter.pending + limiter.size).toBe(0)
    },
  )
})

describe('aimd: properties', () => {
  it('stays in [min, max], and a burst decreases at most once per generation', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 0, max: 24 }),
        fc.double({ min: 0, max: 0.99, noNaN: true }),
        fc.array(fc.constantFrom('ok', 'overload', 'error'), { minLength: 1, maxLength: 60 }),
        async (min, extra, decrease, outcomes) => {
          const max = min + extra
          const limiter = createLimiter({ concurrency: aimd({ min, max, decrease }) })
          const seen: number[] = []
          let running = 0
          let worst = 0
          const runs = outcomes.map((o) =>
            limiter
              .run(async () => {
                worst = Math.max(worst, ++running - limiter.concurrency)
                await Promise.resolve()
                running--
                seen.push(limiter.concurrency)
                if (o == 'overload') throw overload()
                if (o == 'error') throw new Error('x')
              })
              .then(
                () => seen.push(limiter.concurrency),
                () => seen.push(limiter.concurrency),
              ),
          )
          await Promise.all(runs)
          expect(worst).toBeLessThanOrEqual(0)
          for (const c of seen) {
            expect(c).toBeGreaterThanOrEqual(min)
            expect(c).toBeLessThanOrEqual(max)
          }
          // A burst: every running task fails with overload together.
          const before = limiter.concurrency
          const burst = hold(limiter, before)
          for (const d of burst.started) d.reject(overload())
          await flush()
          expect(limiter.concurrency).toBe(Math.max(min, Math.floor(before * decrease)))
        },
      ),
      { numRuns: 100 },
    )
  })
})

describe('aimd: validation', () => {
  it('rejects invalid options with RangeError', () => {
    for (const opts of [
      { min: 0 },
      { min: 1.5 },
      { min: Infinity },
      { min: Number.NaN },
      { max: 0 },
      { max: 2.5 },
      { max: Number.NaN },
      { min: 4, max: 3 },
      { initial: 0 },
      { initial: 65 },
      { initial: 2.5 },
      { min: 2, initial: 1 },
      { max: Infinity, initial: Infinity },
      { decrease: -0.1 },
      { decrease: 1 },
      { decrease: Number.NaN },
    ] as AimdOptions[]) {
      expect(() => aimd(opts)).toThrow(RangeError)
    }
    expect(() => aimd({ min: 0 })).toThrow('Invalid min')
    expect(() => aimd({ min: 4, max: 3 })).toThrow('Invalid max')
    expect(() => aimd({ initial: 99 })).toThrow('Invalid initial')
    expect(() => aimd({ decrease: 1 })).toThrow('Invalid decrease')
  })

  it('accepts max: Infinity and a max equal to min', async () => {
    const unbounded = createLimiter({ concurrency: aimd({ max: Infinity, initial: 100 }) })
    await succeed(unbounded, 100)
    expect(unbounded.concurrency).toBe(101)
    const pinned = createLimiter({ concurrency: aimd({ min: 2, max: 2 }) })
    await succeed(pinned, 10)
    await pinned.run(() => Promise.reject(overload())).catch(() => {})
    expect(pinned.concurrency).toBe(2)
  })

  it('still validates a fixed concurrency', () => {
    expect(() => createLimiter({ concurrency: 0 })).toThrow('Invalid concurrency')
    expect(() => createLimiter({ concurrency: aimd() }).setConcurrency(0)).toThrow(
      'Invalid concurrency',
    )
  })
})

describe('aimd: types and exports', () => {
  it('is exported from promisepilot/limiter and the root', () => {
    expect(root.aimd).toBe(aimd)
    expectTypeOf(aimd).parameter(0).toEqualTypeOf<AimdOptions | undefined>()
    expectTypeOf(aimd()).toEqualTypeOf<ConcurrencyStrategy>()
    expectTypeOf<LimiterOptions['concurrency']>().toEqualTypeOf<
      number | ConcurrencyStrategy | undefined
    >()
    expectTypeOf<AimdOptions>().toEqualTypeOf<{
      min?: number
      max?: number
      initial?: number
      decrease?: number
      isOverload?: (err: unknown) => boolean
    }>()
    expectTypeOf<root.ConcurrencyStrategy>().toEqualTypeOf<ConcurrencyStrategy>()
    expectTypeOf<root.AimdOptions>().toEqualTypeOf<AimdOptions>()
    const limiter = createLimiter({ concurrency: aimd() })
    // @ts-expect-error -- setConcurrency takes a number, not a strategy
    expect(() => limiter.setConcurrency(aimd())).toThrow('Invalid concurrency')
  })
})
