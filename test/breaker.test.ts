import * as fc from 'fast-check'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import {
  AbortError,
  BreakerOpenError,
  createBreaker,
  type Breaker,
  type BreakerOptions,
  type BreakerState,
} from '../src/breaker/index'
import * as root from '../src/index'
import { retry } from '../src/retry/retry'
import { retryOn } from '../src/retry/predicates'
import { createTestClock, flush, settle } from './helpers/clock'
import { deferred } from './helpers/deferred'

const boom = () => Promise.reject(new Error('boom'))
const ok = async () => 'ok'

/** Runs `n` failing calls and waits for all of them to settle. */
async function fail(breaker: Breaker, n: number) {
  for (let i = 0; i < n; i++) {
    // oxlint-disable-next-line no-await-in-loop -- sequential on purpose
    await breaker.run(boom).catch(() => {})
  }
}

/** Records every state the breaker reports. */
function watch(breaker: Breaker) {
  const states: BreakerState[] = []
  const off = breaker.subscribe((s) => states.push(s))
  return { states, off }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createBreaker: closed', () => {
  it('starts closed and passes results, errors and a signal through', async () => {
    const breaker = createBreaker()
    expect(breaker.state).toBe('closed')
    let got: AbortSignal | undefined
    expect(
      await breaker.run(async (signal) => {
        got = signal
        return 42
      }),
    ).toBe(42)
    expect(got).toBeInstanceOf(AbortSignal)
    expect(got!.aborted).toBe(false)
    const error = new Error('x')
    await expect(breaker.run(() => Promise.reject(error))).rejects.toBe(error)
  })

  it('opens after `failureThreshold` (default 5) consecutive failures', async () => {
    const breaker = createBreaker()
    const { states } = watch(breaker)
    await fail(breaker, 4)
    expect(breaker.state).toBe('closed')
    await fail(breaker, 1)
    expect(breaker.state).toBe('open')
    expect(states).toEqual(['open'])
  })

  it('a success resets the count of consecutive failures', async () => {
    const breaker = createBreaker({ failureThreshold: 3 })
    await fail(breaker, 2)
    await breaker.run(ok)
    await fail(breaker, 2)
    expect(breaker.state).toBe('closed')
    await fail(breaker, 1)
    expect(breaker.state).toBe('open')
  })

  it('counts a function that throws synchronously as a failure', async () => {
    const breaker = createBreaker({ failureThreshold: 1 })
    const error = new Error('sync')
    await expect(
      breaker.run(() => {
        throw error
      }),
    ).rejects.toBe(error)
    expect(breaker.state).toBe('open')
  })

  it('does not count AbortError by default; it neither fails nor resets the count', async () => {
    const breaker = createBreaker({ failureThreshold: 2 })
    await fail(breaker, 1)
    await breaker.run(() => Promise.reject(new AbortError())).catch(() => {})
    await breaker.run(() => Promise.reject(new AbortError())).catch(() => {})
    expect(breaker.state).toBe('closed')
    await fail(breaker, 1)
    expect(breaker.state).toBe('open')
  })

  it('a custom isFailure decides which errors count', async () => {
    const isFailure = vi.fn<(err: unknown) => boolean>(
      (err) => (err as { status?: number }).status !== 404,
    )
    const breaker = createBreaker({ failureThreshold: 1, isFailure })
    const notFound = { status: 404 }
    await expect(breaker.run(() => Promise.reject(notFound))).rejects.toBe(notFound)
    expect(isFailure).toHaveBeenCalledWith(notFound)
    expect(breaker.state).toBe('closed')
    // A custom predicate replaces the default: an AbortError counts if it says so.
    await breaker.run(() => Promise.reject(new AbortError())).catch(() => {})
    expect(breaker.state).toBe('open')
  })

  it('a throwing isFailure rejects the call with its error and counts a failure', async () => {
    const oops = new Error('predicate')
    const breaker = createBreaker({
      failureThreshold: 1,
      isFailure: () => {
        throw oops
      },
    })
    await expect(breaker.run(boom)).rejects.toBe(oops)
    expect(breaker.state).toBe('open')
  })

  it('concurrent failures open it once; failures that settle after it opened are ignored', async () => {
    const clock = createTestClock()
    const breaker = createBreaker({ failureThreshold: 2, resetTimeout: 100, clock })
    const { states } = watch(breaker)
    const tasks = Array.from({ length: 5 }, () => deferred<never>())
    const results = tasks.map((t) => settle(breaker.run(() => t.promise)))
    tasks[0]!.reject(new Error('a'))
    tasks[1]!.reject(new Error('b'))
    await flush()
    expect(breaker.state).toBe('open')
    await clock.advance(50)
    tasks[2]!.reject(new Error('c'))
    tasks[3]!.reject(new Error('d'))
    await flush()
    expect(states).toEqual(['open'])
    // The late failures did not restart the reset timeout.
    await clock.advance(50)
    expect(breaker.state).toBe('half-open')
    // A late success does not count as a trial.
    tasks[4]!.resolve(undefined as never)
    await flush()
    expect(breaker.state).toBe('half-open')
    expect(results.map((r) => r.state)).toEqual([
      'rejected',
      'rejected',
      'rejected',
      'rejected',
      'fulfilled',
    ])
  })
})

describe('createBreaker: open', () => {
  it('rejects at once with BreakerOpenError without calling fn', async () => {
    const clock = createTestClock(1000)
    const breaker = createBreaker({ failureThreshold: 1, clock })
    await fail(breaker, 1)
    const fn = vi.fn<() => Promise<string>>(ok)
    const error = await breaker.run(fn).catch((e: unknown) => e)
    expect(fn).not.toHaveBeenCalled()
    expect(error).toBeInstanceOf(BreakerOpenError)
    expect(error).toBeInstanceOf(Error)
    expect((error as BreakerOpenError).name).toBe('BreakerOpenError')
    expect((error as BreakerOpenError).message).toBe('Breaker is open')
    expect((error as BreakerOpenError).retryAfter).toBe(30_000)
  })

  it('retryAfter is the time left until half-open', async () => {
    const clock = createTestClock()
    const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 1000, clock })
    await fail(breaker, 1)
    await clock.advance(400)
    const error = (await breaker.run(ok).catch((e: unknown) => e)) as BreakerOpenError
    expect(error.retryAfter).toBe(600)
  })

  it('becomes half-open after resetTimeout and notifies subscribers', async () => {
    const clock = createTestClock()
    const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 1000, clock })
    const { states } = watch(breaker)
    await fail(breaker, 1)
    await clock.advance(999)
    expect(breaker.state).toBe('open')
    await clock.advance(1)
    expect(breaker.state).toBe('half-open')
    expect(states).toEqual(['open', 'half-open'])
    // No timer is left behind while open.
    expect(clock.timers).toBe(0)
  })

  it('reaches half-open on run() too, without reading state first', async () => {
    const clock = createTestClock()
    const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 10, clock })
    const { states } = watch(breaker)
    await fail(breaker, 1)
    await clock.advance(10)
    expect(await breaker.run(ok)).toBe('ok')
    expect(states).toEqual(['open', 'half-open', 'closed'])
  })

  it('resetTimeout: 0 makes the next call a trial', async () => {
    const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 0 })
    await fail(breaker, 1)
    expect(breaker.state).toBe('half-open')
  })
})

/** A breaker with `failureThreshold: 1` and `resetTimeout: 100`, already half-open. */
async function halfOpen(opts: BreakerOptions = {}) {
  const clock = createTestClock()
  const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 100, clock, ...opts })
  await fail(breaker, 1)
  await clock.advance(100)
  expect(breaker.state).toBe('half-open')
  return { clock, breaker }
}

describe('createBreaker: half-open', () => {
  it('a successful trial closes it', async () => {
    const { breaker } = await halfOpen()
    const { states } = watch(breaker)
    expect(await breaker.run(ok)).toBe('ok')
    expect(breaker.state).toBe('closed')
    expect(states).toEqual(['closed'])
  })

  it('a failed trial opens it again with a fresh resetTimeout', async () => {
    const { breaker, clock } = await halfOpen()
    await clock.advance(30)
    await fail(breaker, 1)
    expect(breaker.state).toBe('open')
    const error = (await breaker.run(ok).catch((e: unknown) => e)) as BreakerOpenError
    expect(error.retryAfter).toBe(100)
  })

  it('lets one trial run by default; extra calls reject with retryAfter 0', async () => {
    const { breaker } = await halfOpen()
    const trial = deferred<string>()
    const first = settle(breaker.run(() => trial.promise))
    const fn = vi.fn<() => Promise<string>>(ok)
    const error = (await breaker.run(fn).catch((e: unknown) => e)) as BreakerOpenError
    expect(fn).not.toHaveBeenCalled()
    expect(error).toBeInstanceOf(BreakerOpenError)
    expect(error.retryAfter).toBe(0)
    trial.resolve('t')
    await flush()
    expect(first.value).toBe('t')
    expect(breaker.state).toBe('closed')
  })

  it('halfOpenMax trials must all succeed to close', async () => {
    const { breaker } = await halfOpen({ halfOpenMax: 3 })
    const trials = Array.from({ length: 3 }, () => deferred<string>())
    for (const t of trials) void breaker.run(() => t.promise)
    await expect(breaker.run(ok)).rejects.toBeInstanceOf(BreakerOpenError)
    trials[0]!.resolve('a')
    trials[1]!.resolve('b')
    await flush()
    expect(breaker.state).toBe('half-open')
    // Trials that succeeded still take their places: no extra trial is admitted.
    await expect(breaker.run(ok)).rejects.toBeInstanceOf(BreakerOpenError)
    trials[2]!.resolve('c')
    await flush()
    expect(breaker.state).toBe('closed')
  })

  it('sequential trials count too', async () => {
    const { breaker } = await halfOpen({ halfOpenMax: 2 })
    await breaker.run(ok)
    expect(breaker.state).toBe('half-open')
    await breaker.run(ok)
    expect(breaker.state).toBe('closed')
  })

  it('any failed trial opens it, even after other trials succeeded', async () => {
    const { breaker } = await halfOpen({ halfOpenMax: 2 })
    const a = deferred<string>()
    const b = deferred<string>()
    void breaker.run(() => a.promise)
    const second = settle(breaker.run(() => b.promise))
    a.resolve('a')
    await flush()
    b.reject(new Error('b'))
    await flush()
    expect(second.state).toBe('rejected')
    expect(breaker.state).toBe('open')
  })

  it('a trial that ends with a non-failure error frees its place without deciding', async () => {
    const { breaker } = await halfOpen()
    await breaker.run(() => Promise.reject(new AbortError())).catch(() => {})
    expect(breaker.state).toBe('half-open')
    expect(await breaker.run(ok)).toBe('ok')
    expect(breaker.state).toBe('closed')
  })
})

describe('createBreaker: reset', () => {
  it('forces closed, clears counters and notifies', async () => {
    const breaker = createBreaker({ failureThreshold: 2 })
    const { states } = watch(breaker)
    await fail(breaker, 2)
    breaker.reset()
    expect(breaker.state).toBe('closed')
    expect(states).toEqual(['open', 'closed'])
    await fail(breaker, 1)
    expect(breaker.state).toBe('closed')
  })

  it('clears the failure count while closed, without notifying', async () => {
    const breaker = createBreaker({ failureThreshold: 2 })
    const { states } = watch(breaker)
    await fail(breaker, 1)
    breaker.reset()
    await fail(breaker, 1)
    expect(breaker.state).toBe('closed')
    expect(states).toEqual([])
  })

  it('ignores outcomes of calls started before the reset', async () => {
    const breaker = createBreaker({ failureThreshold: 1 })
    const late = deferred<never>()
    const call = settle(breaker.run(() => late.promise))
    breaker.reset()
    late.reject(new Error('late'))
    await flush()
    expect(call.state).toBe('rejected')
    expect(breaker.state).toBe('closed')
  })

  it('ends half-open: running trials no longer count', async () => {
    const clock = createTestClock()
    const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 10, clock })
    await fail(breaker, 1)
    await clock.advance(10)
    const trial = deferred<never>()
    void breaker.run(() => trial.promise).catch(() => {})
    breaker.reset()
    trial.reject(new Error('late'))
    await flush()
    expect(breaker.state).toBe('closed')
  })
})

describe('createBreaker: subscribe', () => {
  it('returns an unsubscribe function', async () => {
    const breaker = createBreaker({ failureThreshold: 1 })
    const { states, off } = watch(breaker)
    off()
    off()
    await fail(breaker, 1)
    expect(states).toEqual([])
  })

  it('isolates listeners: one that throws does not stop the others; its error is reported', async () => {
    const reported: (() => void)[] = []
    vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((fn) => {
      reported.push(fn)
    })
    const breaker = createBreaker({ failureThreshold: 1 })
    const oops = new Error('listener')
    const before = vi.fn<(s: BreakerState) => void>()
    const after = vi.fn<(s: BreakerState) => void>()
    breaker.subscribe(before)
    breaker.subscribe(() => {
      throw oops
    })
    breaker.subscribe(after)
    await fail(breaker, 1)
    expect(before).toHaveBeenCalledWith('open')
    expect(after).toHaveBeenCalledWith('open')
    expect(breaker.state).toBe('open')
    vi.restoreAllMocks()
    expect(reported).toHaveLength(1)
    expect(reported[0]).toThrow(oops)
  })

  it('a listener added while notifying is called from the next change on', async () => {
    const breaker = createBreaker({ failureThreshold: 1 })
    const late = vi.fn<(s: BreakerState) => void>()
    breaker.subscribe(() => breaker.subscribe(late))
    await fail(breaker, 1)
    expect(late).not.toHaveBeenCalled()
    breaker.reset()
    expect(late).toHaveBeenCalledWith('closed')
  })
})

describe('createBreaker: signal', () => {
  it('passes opts.signal itself to fn, or a fresh signal that never aborts', async () => {
    const breaker = createBreaker()
    const c = new AbortController()
    const got: AbortSignal[] = []
    const fn = async (signal: AbortSignal) => {
      got.push(signal)
    }
    await breaker.run(fn, { signal: c.signal })
    await breaker.run(fn)
    await breaker.run(fn)
    expect(got[0]).toBe(c.signal)
    expect(got[1]).not.toBe(got[2])
    expect(got[1]!.aborted).toBe(false)
  })

  it('leaves the signal to fn: it settles with fn, and an AbortError from fn is neutral', async () => {
    const breaker = createBreaker({ failureThreshold: 1 })
    const c = new AbortController()
    const call = settle(
      breaker.run(
        (signal) =>
          new Promise((_, reject) =>
            signal.addEventListener('abort', () => reject(new AbortError()), { once: true }),
          ),
        { signal: c.signal },
      ),
    )
    await flush()
    expect(call.state).toBe('pending')
    c.abort()
    await flush()
    expect(call.error).toBeInstanceOf(AbortError)
    expect(breaker.state).toBe('closed')
  })

  it('a DOMException AbortError (aborted fetch) is neutral too', async () => {
    const breaker = createBreaker({ failureThreshold: 1 })
    const c = new AbortController()
    c.abort()
    await expect(
      breaker.run((signal) => Promise.reject(signal.reason), { signal: c.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(breaker.state).toBe('closed')
  })

  it('an already aborted signal rejects with AbortError without calling fn, and is neutral', async () => {
    const breaker = createBreaker({ failureThreshold: 1 })
    const fn = vi.fn<() => Promise<string>>(ok)
    await expect(breaker.run(fn, { signal: AbortSignal.abort() })).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(fn).not.toHaveBeenCalled()
    expect(breaker.state).toBe('closed')
  })

  it('an already aborted signal does not use up a half-open trial place', async () => {
    const clock = createTestClock()
    const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 100, clock })
    await fail(breaker, 1)
    await clock.advance(100)
    expect(breaker.state).toBe('half-open')
    await expect(breaker.run(ok, { signal: AbortSignal.abort() })).rejects.toMatchObject({
      name: 'AbortError',
    })
    await expect(breaker.run(ok)).resolves.toBe('ok')
    expect(breaker.state).toBe('closed')
  })

  it('an open breaker rejects with BreakerOpenError whatever the signal', async () => {
    const breaker = createBreaker({ failureThreshold: 1 })
    await fail(breaker, 1)
    const fn = vi.fn<() => Promise<string>>(ok)
    await expect(breaker.run(fn, { signal: AbortSignal.abort() })).rejects.toBeInstanceOf(
      BreakerOpenError,
    )
    expect(fn).not.toHaveBeenCalled()
  })
})

describe('createBreaker: wrap', () => {
  it('keeps the signature and goes through the breaker', async () => {
    const breaker = createBreaker({ failureThreshold: 1 })
    const add = vi.fn<(a: number, b: string) => Promise<string>>(async (a, b) => `${a}${b}`)
    const wrapped = breaker.wrap(add)
    expectTypeOf(wrapped).toEqualTypeOf<(a: number, b: string) => Promise<string>>()
    expect(await wrapped(1, 'x')).toBe('1x')
    const failing = breaker.wrap(async (_n: number) => boom())
    await failing(1).catch(() => {})
    await expect(wrapped(2, 'y')).rejects.toBeInstanceOf(BreakerOpenError)
    expect(add).toHaveBeenCalledTimes(1)
  })
})

describe('createBreaker: validation', () => {
  it.each<BreakerOptions>([
    { failureThreshold: 0 },
    { failureThreshold: 1.5 },
    { failureThreshold: Infinity },
    { failureThreshold: NaN },
    { halfOpenMax: 0 },
    { halfOpenMax: 2.5 },
    { halfOpenMax: Infinity },
    { resetTimeout: -1 },
    { resetTimeout: NaN },
    { resetTimeout: Infinity },
  ])('throws RangeError for %o', (opts) => {
    expect(() => createBreaker(opts)).toThrow(RangeError)
  })
})

describe('createBreaker: types', () => {
  it('infers result types and exposes the state union', () => {
    const breaker = createBreaker()
    expectTypeOf(breaker.run(async () => 1)).toEqualTypeOf<Promise<number>>()
    expectTypeOf<Parameters<typeof breaker.run<number>>[0]>()
      .parameter(0)
      .toEqualTypeOf<AbortSignal>()
    expectTypeOf(breaker.state).toEqualTypeOf<BreakerState>()
    expectTypeOf<BreakerState>().toEqualTypeOf<'closed' | 'open' | 'half-open'>()
    expectTypeOf(breaker.subscribe).parameter(0).toEqualTypeOf<(state: BreakerState) => void>()
    expectTypeOf(breaker.subscribe(() => {})).toEqualTypeOf<() => void>()
    expectTypeOf<BreakerOpenError['retryAfter']>().toEqualTypeOf<number>()
  })

  it('is re-exported from the root entry', () => {
    expect(root.createBreaker).toBe(createBreaker)
    expect(root.BreakerOpenError).toBe(BreakerOpenError)
  })
})

describe('createBreaker: retry integration', () => {
  it('retry waits for half-open using BreakerOpenError.retryAfter', async () => {
    const clock = createTestClock()
    const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 1000, clock })
    await fail(breaker, 1)
    await clock.advance(250)
    const delays: number[] = []
    const fn = vi.fn<() => Promise<string>>(ok)
    const done = settle(
      retry(breaker.wrap(fn), {
        clock,
        random: () => 0,
        onRetry: (_, c) => delays.push(c.delay),
      }),
    )
    await clock.advance(750)
    expect(done.value).toBe('ok')
    expect(delays).toEqual([750])
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('the hint is capped by maxDelay', async () => {
    const clock = createTestClock()
    const breaker = createBreaker({ failureThreshold: 1, clock })
    await fail(breaker, 1)
    const delays: number[] = []
    const done = retry(breaker.wrap(ok), {
      clock,
      retries: 1,
      maxDelay: 500,
      onRetry: (_, c) => delays.push(c.delay),
    }).catch((e: unknown) => e)
    await clock.advance(500)
    expect(delays).toEqual([500])
    expect(await done).toBeInstanceOf(Error)
  })

  it('falls back to backoff when no trial place is free in half-open (retryAfter 0)', async () => {
    const clock = createTestClock()
    const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 0, clock })
    await fail(breaker, 1)
    const trial = deferred<string>()
    void breaker.run(() => trial.promise)
    const delays: number[] = []
    const done = settle(
      retry(breaker.wrap(ok), {
        clock,
        jitter: 'none',
        minDelay: 200,
        onRetry: (_, c) => delays.push(c.delay),
      }),
    )
    await flush()
    expect(delays).toEqual([200])
    trial.resolve('t')
    await clock.advance(200)
    expect(done.value).toBe('ok')
  })

  it('retryOn.network() and retryOn.status() do not match BreakerOpenError', () => {
    const error = new BreakerOpenError(100)
    expect(retryOn.network()(error)).toBe(false)
    expect(retryOn.status()(error)).toBe(false)
  })
})

describe('createBreaker: properties', () => {
  type Op = { kind: 'ok' | 'fail' | 'neutral' } | { kind: 'wait'; ms: number } | { kind: 'reset' }
  const op: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ kind: fc.constantFrom('ok', 'fail', 'neutral' as const) }),
    fc.record({ kind: fc.constant('wait' as const), ms: fc.integer({ min: 0, max: 200 }) }),
    fc.record({ kind: fc.constant('reset' as const) }),
  )

  it('sequential calls follow the reference state machine', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 0, max: 150 }),
        fc.integer({ min: 1, max: 3 }),
        fc.array(op, { maxLength: 60 }),
        async (failureThreshold, resetTimeout, halfOpenMax, ops) => {
          const clock = createTestClock()
          const breaker = createBreaker({ failureThreshold, resetTimeout, halfOpenMax, clock })
          const seen: BreakerState[] = []
          breaker.subscribe((s) => seen.push(s))
          // Reference model.
          let state = 'closed' as BreakerState
          let failures = 0
          let passed = 0
          let openedAt = 0
          const expected: BreakerState[] = []
          const to = (s: BreakerState) => {
            if (s !== state) expected.push(s)
            state = s
            failures = passed = 0
            if (s === 'open') openedAt = clock.now()
          }
          const tick = () => {
            if (state === 'open' && clock.now() - openedAt >= resetTimeout) to('half-open')
          }
          for (const o of ops) {
            if (o.kind === 'wait') {
              // oxlint-disable-next-line no-await-in-loop -- sequential on purpose
              await clock.advance(o.ms)
              continue
            }
            if (o.kind === 'reset') {
              breaker.reset()
              to('closed')
              continue
            }
            tick()
            const fn = vi.fn<() => Promise<number>>(() =>
              o.kind === 'ok'
                ? Promise.resolve(1)
                : Promise.reject(o.kind === 'fail' ? new Error('x') : new AbortError()),
            )
            // oxlint-disable-next-line no-await-in-loop -- sequential on purpose
            const result = await breaker.run(fn).catch((e: unknown) => e)
            const refused = state === 'open'
            expect(fn).toHaveBeenCalledTimes(refused ? 0 : 1)
            expect(result instanceof BreakerOpenError ? result.retryAfter : 'ran').toBe(
              refused ? openedAt + resetTimeout - clock.now() : 'ran',
            )
            if (refused) continue
            if (o.kind === 'fail') {
              if (state === 'half-open' || ++failures >= failureThreshold) to('open')
            } else if (o.kind === 'ok') {
              if (state === 'closed') failures = 0
              else if (++passed >= halfOpenMax) to('closed')
            }
          }
          tick()
          expect(breaker.state).toBe(state)
          expect(seen).toEqual(expected)
          expect(clock.timers).toBe(0)
        },
      ),
    )
  })

  it('at most halfOpenMax trials run at once in half-open', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 5 }),
        fc.array(fc.constantFrom('ok', 'fail', 'neutral', 'call' as const), { maxLength: 40 }),
        async (halfOpenMax, script) => {
          const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 0, halfOpenMax })
          // Every half-open period gets a number; trials are counted per period.
          let period = 0
          breaker.subscribe((s) => {
            if (s === 'half-open') period++
          })
          await fail(breaker, 1)
          const running: { d: ReturnType<typeof deferred<number>>; period: number }[] = []
          let max = 0
          for (const step of script) {
            if (step === 'call') {
              const trial = breaker.state === 'half-open' ? period : 0
              void breaker
                .run(() => {
                  const entry = { d: deferred<number>(), period: trial }
                  running.push(entry)
                  if (trial) {
                    const same = running.filter((r) => r.period === trial).length
                    max = Math.max(max, same)
                  }
                  return entry.d.promise.finally(() => running.splice(running.indexOf(entry), 1))
                })
                .catch(() => {})
              continue
            }
            const d = running[0]?.d
            if (!d) continue
            if (step === 'ok') d.resolve(1)
            else d.reject(step === 'fail' ? new Error('x') : new AbortError())
            // oxlint-disable-next-line no-await-in-loop -- sequential on purpose
            await flush()
          }
          expect(max).toBeLessThanOrEqual(halfOpenMax)
        },
      ),
    )
  })
})

interface NodeLikeProcess {
  on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
}

describe('createBreaker: reliability', () => {
  it('adds no abort listeners to a long-lived signal (10 000 calls)', async () => {
    const breaker = createBreaker({ failureThreshold: 3 })
    const c = new AbortController()
    const add = vi.spyOn(c.signal, 'addEventListener')
    for (let i = 0; i < 10_000; i++) {
      // oxlint-disable-next-line no-await-in-loop -- sequential on purpose
      await breaker.run(i % 4 ? ok : boom, { signal: c.signal }).catch(() => {})
      if (breaker.state === 'open') breaker.reset()
    }
    expect(add).not.toHaveBeenCalled()
  })

  it('produces no unhandled rejections on any cancellation path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (globalThis as unknown as { process: NodeLikeProcess }).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      const late = () =>
        new Promise<never>((_, reject) => clock.setTimeout(() => reject(new Error('late')), 50))
      const breaker = createBreaker({ failureThreshold: 1, resetTimeout: 10, clock })
      const handled: Promise<unknown>[] = []
      const call = (p: Promise<unknown>) => handled.push(p.catch((e: unknown) => e))
      const ctrls = Array.from({ length: 3 }, () => new AbortController())
      call(breaker.run(late, { signal: ctrls[0]!.signal })) // aborted mid-call, fails late
      call(breaker.run(late, { signal: AbortSignal.abort() })) // aborted before, fn still runs
      ctrls[0]!.abort()
      await clock.advance(50) // opens
      call(breaker.run(late, { signal: ctrls[1]!.signal })) // rejected while open
      await clock.advance(10) // half-open
      call(breaker.run(late, { signal: ctrls[2]!.signal })) // the trial, aborted
      call(breaker.run(late)) // no trial place left
      ctrls[2]!.abort()
      breaker.reset()
      call(breaker.run(late))
      await clock.advance(100)
      await Promise.all(handled)
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})
