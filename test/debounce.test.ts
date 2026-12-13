import { describe, expect, expectTypeOf, it } from 'vitest'
import { AbortError } from '../src/core/errors'
import { debounceAsync, type DebouncedFn } from '../src/timing/debounce'
import { createTestClock, flush, settle } from './helpers/clock'
import { recorder } from './helpers/deferred'

describe('debounceAsync: trailing (default)', () => {
  it('runs only the last call after `wait` and shares its result with every caller', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const search = debounceAsync(fn as (q: string, signal: AbortSignal) => Promise<string>, 100, {
      clock,
    })
    const a = settle(search('a'))
    await clock.advance(50)
    const b = settle(search('ab'))
    await clock.advance(99)
    expect(calls).toHaveLength(0)
    await clock.advance(1)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.args).toEqual(['ab'])
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal)
    calls[0]!.d.resolve('result:ab')
    await flush()
    expect(a.value).toBe('result:ab')
    expect(b.value).toBe('result:ab')
  })

  it('passes errors to every caller of the invocation, sync throws included', async () => {
    const clock = createTestClock()
    const boom = new Error('boom')
    const fail = debounceAsync(
      (_signal: AbortSignal): Promise<never> => {
        throw boom
      },
      10,
      { clock },
    )
    const a = settle(fail())
    const b = settle(fail())
    await clock.advance(10)
    expect(a.error).toBe(boom)
    expect(b.error).toBe(boom)
  })

  it('starts a new burst after the previous one ended', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock })
    void d(1)
    await clock.advance(10)
    void d(2)
    await clock.advance(10)
    expect(calls.map((c) => c.args)).toEqual([[1], [2]])
  })

  it('works with the default clock', async () => {
    const d = debounceAsync(async (n: number, _signal: AbortSignal) => n * 2, 1)
    expect(await Promise.all([d(1), d(2)])).toEqual([4, 4])
  })
})

describe('debounceAsync: superseded', () => {
  it("'share' (default): an invocation superseded while running aborts and its callers get the newer result", async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const d = debounceAsync(fn, 10, { clock })
    const a = settle(d('a'))
    await clock.advance(10)
    const b = settle(d('b'))
    await clock.advance(10)
    expect(calls).toHaveLength(2)
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(calls[0]!.signal.reason).toBeInstanceOf(AbortError)
    expect(calls[1]!.signal.aborted).toBe(false)
    calls[0]!.d.resolve('stale')
    await flush()
    expect(a.state).toBe('pending')
    calls[1]!.d.resolve('fresh')
    await flush()
    expect(a.value).toBe('fresh')
    expect(b.value).toBe('fresh')
  })

  it("'share': a stale error is ignored too", async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const d = debounceAsync(fn, 10, { clock })
    const a = settle(d('a'))
    await clock.advance(10)
    void d('b')
    await clock.advance(10)
    calls[0]!.d.reject(new Error('stale'))
    calls[1]!.d.resolve('fresh')
    await flush()
    expect(a.value).toBe('fresh')
  })

  it("'reject': earlier waiting callers reject with AbortError as soon as a newer call arrives", async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const d = debounceAsync(fn, 10, { clock, superseded: 'reject' })
    const a = settle(d('a'))
    const b = settle(d('b'))
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect(b.state).toBe('pending')
    await clock.advance(10)
    calls[0]!.d.resolve('B')
    await flush()
    expect(b.value).toBe('B')
    expect(calls).toHaveLength(1)
  })

  it("'reject': callers of a running invocation reject when a newer invocation starts", async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<string>()
    const d = debounceAsync(fn, 10, { clock, superseded: 'reject' })
    const a = settle(d('a'))
    await clock.advance(10)
    const b = settle(d('b'))
    await clock.advance(5)
    expect(a.state).toBe('pending')
    await clock.advance(5)
    expect(a.error).toBeInstanceOf(AbortError)
    expect(calls[0]!.signal.aborted).toBe(true)
    calls[0]!.d.resolve('stale')
    calls[1]!.d.resolve('fresh')
    await flush()
    expect(b.value).toBe('fresh')
  })
})

describe('debounceAsync: leading / trailing', () => {
  it('leading: runs the first call at once; a lone call is not repeated at the trailing edge', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock, leading: true })
    const a = settle(d(1))
    expect(calls).toHaveLength(1)
    calls[0]!.d.resolve(1)
    await clock.advance(20)
    expect(calls).toHaveLength(1)
    expect(a.value).toBe(1)
  })

  it('leading + trailing: a second call in the window runs at the trailing edge', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock, leading: true })
    const a = settle(d(1))
    await clock.advance(5)
    const b = settle(d(2))
    await clock.advance(9)
    expect(calls).toHaveLength(1)
    await clock.advance(1)
    expect(calls.map((c) => c.args)).toEqual([[1], [2]])
    calls[1]!.d.resolve(2)
    await flush()
    expect(a.value).toBe(2) // the leading run was still running, so it was superseded
    expect(b.value).toBe(2)
  })

  it("leading only: calls inside the window share the leading result ('share')", async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock, leading: true, trailing: false })
    const a = settle(d(1))
    calls[0]!.d.resolve(1)
    await clock.advance(5)
    const b = settle(d(2)) // the leading run already finished
    const c = settle(d(3))
    await clock.advance(20)
    expect(calls).toHaveLength(1)
    expect([a.value, b.value, c.value]).toEqual([1, 1, 1])
    void d(4) // a new burst runs at once again
    expect(calls).toHaveLength(2)
  })

  it('leading only: a dropped call joins a leading run that is still running', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock, leading: true, trailing: false })
    void d(1).catch(() => {})
    const b = settle(d(2))
    await clock.advance(10)
    expect(b.state).toBe('pending')
    calls[0]!.d.reject(new Error('x'))
    await flush()
    expect((b.error as Error).message).toBe('x')
  })

  it("leading only, 'reject': calls inside the window reject with AbortError", async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, {
      clock,
      leading: true,
      trailing: false,
      superseded: 'reject',
    })
    const a = settle(d(1))
    const b = settle(d(2))
    await clock.advance(10)
    expect(b.error).toBeInstanceOf(AbortError)
    calls[0]!.d.resolve(1)
    await flush()
    expect(a.value).toBe(1)
  })

  it('neither leading nor trailing: calls never run and reject with AbortError', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock, trailing: false })
    const a = settle(d(1))
    await clock.advance(10)
    expect(calls).toHaveLength(0)
    expect(a.error).toBeInstanceOf(AbortError)
  })
})

describe('debounceAsync: maxWait', () => {
  it('runs pending calls at least every `maxWait` under a steady stream of calls', async () => {
    const clock = createTestClock()
    const starts: number[] = []
    const d = debounceAsync(
      async (n: number, _signal: AbortSignal) => {
        starts.push(clock.now())
        return n
      },
      100,
      { clock, maxWait: 250 },
    )
    const results = []
    for (let t = 0; t <= 600; t += 50) {
      results.push(settle(d(t)))
      // oxlint-disable-next-line no-await-in-loop -- calls are spaced in time
      await clock.advance(50)
    }
    await clock.advance(200)
    // The first waiting call starts the maxWait timer; the trailing edge ends the last burst.
    expect(starts).toEqual([250, 500, 700])
    expect(results.map((r) => r.value)).toEqual([
      200, 200, 200, 200, 200, 450, 450, 450, 450, 450, 600, 600, 600,
    ])
  })

  it('a maxWait shorter than wait still bounds the delay', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 100, { clock, maxWait: 30 })
    void d(1)
    await clock.advance(30)
    expect(calls).toHaveLength(1)
    await clock.advance(100)
    expect(calls).toHaveLength(1)
    expect(clock.timers).toBe(0)
  })

  it('has no effect without trailing', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 100, { clock, leading: true, trailing: false, maxWait: 30 })
    void d(1)
    void d(2).catch(() => {})
    await clock.advance(99)
    expect(calls).toHaveLength(1)
  })
})

describe('debounceAsync: flush, cancel, pending', () => {
  it('flush runs waiting calls at once and resolves with the result', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 100, { clock })
    const a = settle(d(1))
    expect(d.pending).toBe(true)
    const f = settle(d.flush())
    expect(calls).toHaveLength(1)
    expect(clock.timers).toBe(0)
    calls[0]!.d.resolve(7)
    await flush()
    expect(a.value).toBe(7)
    expect(f.value).toBe(7)
    expect(d.pending).toBe(false)
  })

  it('flush waits for a running invocation, and resolves undefined when idle', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock, leading: true })
    expect(await d.flush()).toBeUndefined()
    void d(1)
    const f = settle(d.flush())
    calls[0]!.d.resolve(1)
    await flush()
    expect(f.value).toBe(1)
    expect(calls).toHaveLength(1)
  })

  it('flush runs waiting calls even with trailing: false', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock, trailing: false })
    const a = settle(d(1))
    void d.flush()
    calls[0]!.d.resolve(1)
    await flush()
    expect(a.value).toBe(1)
  })

  it('flush ends the burst: the next leading call runs at once', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock, leading: true, maxWait: 5 })
    void d(1)
    void d(2)
    void d.flush()
    void d(3)
    expect(calls.map((c) => c.args)).toEqual([[1], [2], [3]])
  })

  it('cancel rejects waiting callers, aborts the running invocation and clears timers', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock, leading: true, maxWait: 50 })
    const a = settle(d(1))
    const b = settle(d(2))
    expect(d.pending).toBe(true)
    d.cancel()
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect(b.error).toBeInstanceOf(AbortError)
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(d.pending).toBe(false)
    expect(clock.timers).toBe(0)
    calls[0]!.d.resolve(1)
    void d(3).catch(() => {})
    expect(calls).toHaveLength(2) // usable again, new burst
    d.cancel()
    d.cancel()
  })

  it('pending is true while a call waits or an invocation runs', async () => {
    const clock = createTestClock()
    const { fn, calls } = recorder<number>()
    const d = debounceAsync(fn, 10, { clock })
    expect(d.pending).toBe(false)
    void d(1)
    expect(d.pending).toBe(true)
    await clock.advance(10)
    expect(d.pending).toBe(true)
    calls[0]!.d.resolve(1)
    await flush()
    expect(d.pending).toBe(false)
  })
})

const one = async (_s: AbortSignal) => 1

describe('debounceAsync: validation and types', () => {
  it('throws RangeError for an invalid wait or maxWait', () => {
    const fn = one
    for (const bad of [-1, Number.NaN, Infinity]) {
      expect(() => debounceAsync(fn, bad)).toThrow(RangeError)
      expect(() => debounceAsync(fn, 1, { maxWait: bad })).toThrow(RangeError)
    }
    expect(() => debounceAsync(fn, 0, { maxWait: 0 })).not.toThrow()
  })

  it('infers argument and result types', () => {
    const d = debounceAsync(async (q: string, n: number, _signal: AbortSignal) => q.length + n, 1)
    expectTypeOf(d).toEqualTypeOf<DebouncedFn<[q: string, n: number], number>>()
    expectTypeOf(d).parameters.toEqualTypeOf<[q: string, n: number]>()
    expectTypeOf(d).returns.toEqualTypeOf<Promise<number>>()
    expectTypeOf(d.flush).returns.toEqualTypeOf<Promise<number | undefined>>()
    expectTypeOf(d.cancel).returns.toBeVoid()
    expectTypeOf(d.pending).toBeBoolean()
    const onlySignal = debounceAsync(async (_signal: AbortSignal) => 'x', 1)
    expectTypeOf(onlySignal).parameters.toEqualTypeOf<[]>()
    // @ts-expect-error -- wrong argument type
    void d(1, 2)
    // @ts-expect-error -- the signal is supplied by debounceAsync
    void d('q', 1, new AbortController().signal)
  })

  it('accepts functions that take no signal', async () => {
    const noSignal = debounceAsync(async (q: string, n: number) => q.repeat(n), 1)
    expectTypeOf(noSignal).toEqualTypeOf<DebouncedFn<[q: string, n: number], string>>()
    const noArgs = debounceAsync(async () => 1, 1)
    expectTypeOf(noArgs).toEqualTypeOf<DebouncedFn<[], number>>()
    const nullable = debounceAsync(async (q: string | undefined) => q, 1)
    expectTypeOf(nullable).parameters.toEqualTypeOf<[q: string | undefined]>()
    // @ts-expect-error -- no arguments
    void noArgs(1)
    // Optional and rest parameters would receive the signal at run time, so they are rejected.
    // @ts-expect-error -- optional parameter without a signal parameter
    debounceAsync(async (q?: string) => q, 1)
    // @ts-expect-error -- rest parameter without a signal parameter
    debounceAsync(async (...qs: string[]) => qs, 1)
    // @ts-expect-error -- not async
    debounceAsync((q: string) => q, 1)
    expect(await Promise.all([noSignal('a', 2), noArgs()])).toEqual(['aa', 1])
  })
})
