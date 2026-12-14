import * as fc from 'fast-check'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { AbortError } from '../src/core/errors'
import { mapLimit } from '../src/limiter/map-limit'
import { createTestClock, flush, settle } from './helpers/clock'

/** Counts how many calls of the returned fn run at once. */
function tracked<I, O>(work: (item: I, index: number, signal: AbortSignal) => Promise<O>) {
  const stats = { running: 0, max: 0, calls: 0 }
  const fn = async (item: I, index: number, signal: AbortSignal) => {
    stats.calls += 1
    stats.running += 1
    stats.max = Math.max(stats.max, stats.running)
    try {
      return await work(item, index, signal)
    } finally {
      stats.running -= 1
    }
  }
  return { fn, stats }
}

/** Iterator that records how far it was pulled and whether it was closed. */
function probe(n: number) {
  const log = { pulled: 0, closed: false }
  function* gen() {
    try {
      for (let i = 0; i < n; i++) {
        log.pulled = i + 1
        yield i
      }
    } finally {
      log.closed = true
    }
  }
  return { items: gen(), log }
}

const never = <T>() => new Promise<T>(() => {})

async function* slowCount(n: number) {
  for (let i = 0; i < n; i++) {
    // oxlint-disable-next-line no-await-in-loop -- yields one at a time on purpose
    await flush()
    yield i
  }
}

async function* oneString() {
  yield 'a'
}

describe('mapLimit', () => {
  it('maps in input order with at most `limit` calls at once', async () => {
    const clock = createTestClock()
    const durations = [30, 10, 20, 5, 15, 25, 1]
    const { fn, stats } = tracked(
      (d: number, i: number) =>
        new Promise<string>((resolve) => clock.setTimeout(() => resolve(`${i}:${d}`), d)),
    )
    const out = settle(mapLimit(durations, 3, fn))
    await clock.advance(100)
    expect(out.value).toEqual(durations.map((d, i) => `${i}:${d}`))
    expect(stats.max).toBe(3)
    expect(stats.calls).toBe(durations.length)
  })

  it('resolves with [] for empty input', async () => {
    await expect(mapLimit([], 2, async () => 1)).resolves.toEqual([])
    await expect(mapLimit((async function* () {})(), 2, async () => 1)).resolves.toEqual([])
  })

  it('accepts any Iterable and pulls items lazily', async () => {
    const { items, log } = probe(10)
    const gates: (() => void)[] = []
    const out = mapLimit(items, 2, (n) => new Promise<number>((r) => gates.push(() => r(n * 2))))
    await flush()
    expect(log.pulled).toBe(2)
    gates.shift()!()
    await flush()
    expect(log.pulled).toBe(3)
    while (gates.length) {
      gates.shift()!()
      // oxlint-disable-next-line no-await-in-loop -- one at a time on purpose
      await flush()
    }
    await expect(out).resolves.toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18])
    expect(log.closed).toBe(true)
    await expect(mapLimit(new Set(['a', 'b']), 1, async (s, i) => s + i)).resolves.toEqual([
      'a0',
      'b1',
    ])
  })

  it('accepts an AsyncIterable', async () => {
    const { fn, stats } = tracked(async (n: number) => {
      await flush()
      return n + 1
    })
    await expect(mapLimit(slowCount(5), 2, fn)).resolves.toEqual([1, 2, 3, 4, 5])
    expect(stats.max).toBeLessThanOrEqual(2)
  })

  it('accepts limit = Infinity', async () => {
    const { fn, stats } = tracked(async (n: number) => {
      await flush()
      return n
    })
    await expect(mapLimit([1, 2, 3, 4], Infinity, fn)).resolves.toEqual([1, 2, 3, 4])
    expect(stats.max).toBe(4)
  })

  it('rejects an invalid limit', async () => {
    for (const bad of [0, -1, 2.5, Number.NaN]) {
      // oxlint-disable-next-line no-await-in-loop -- independent checks
      await expect(mapLimit([1], bad, async (n) => n)).rejects.toBeInstanceOf(RangeError)
    }
  })

  it('infers item and result types', () => {
    expectTypeOf(mapLimit([1, 2], 1, async (n) => String(n))).toEqualTypeOf<Promise<string[]>>()
    expectTypeOf(mapLimit(oneString(), 1, async (s) => s.length)).toEqualTypeOf<Promise<number[]>>()
    mapLimit(['x'], 1, async (item, index, signal) => {
      expectTypeOf(item).toEqualTypeOf<string>()
      expectTypeOf(index).toEqualTypeOf<number>()
      expectTypeOf(signal).toEqualTypeOf<AbortSignal>()
    })
  })
})

describe('mapLimit: errors', () => {
  it('by default rejects with the first error, aborts running calls and stops pulling', async () => {
    const { items, log } = probe(10)
    const boom = new Error('boom')
    const signals: AbortSignal[] = []
    const out = settle(
      mapLimit(items, 2, async (n, _i, signal) => {
        signals.push(signal)
        if (n === 1) {
          await flush()
          throw boom
        }
        return never<number>()
      }),
    )
    await flush()
    await flush()
    expect(out.error).toBe(boom)
    expect(signals[0]!.aborted).toBe(true)
    expect(signals[0]!.reason).toBe(boom)
    expect(log.pulled).toBe(2)
    expect(log.closed).toBe(true)
  })

  it('stopOnError: false runs everything and rejects with an AggregateError in index order', async () => {
    const e1 = new Error('1')
    const e3 = new Error('3')
    const fn = vi.fn<(n: number) => Promise<number>>(async (n) => {
      if (n === 1) {
        await flush()
        throw e1
      }
      if (n === 3) throw e3
      return n
    })
    const err = await mapLimit([0, 1, 2, 3, 4], 2, fn, { stopOnError: false }).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(AggregateError)
    expect((err as AggregateError).errors).toEqual([e1, e3])
    expect(fn).toHaveBeenCalledTimes(5)
    await expect(mapLimit([1, 2], 1, async (n) => n, { stopOnError: false })).resolves.toEqual([
      1, 2,
    ])
  })

  it('rejects with the first of several simultaneous errors', async () => {
    const errors = [new Error('a'), new Error('b')]
    await expect(mapLimit([0, 1], 2, (n) => Promise.reject(errors[n]))).rejects.toBe(errors[0])
  })

  it('stops iterators without return() and ignores a failing return()', async () => {
    const boom = new Error('boom')
    await expect(mapLimit([1, 2, 3], 1, () => Promise.reject(boom))).rejects.toBe(boom)
    let closed = 0
    const items: Iterable<number> = {
      [Symbol.iterator]: () => ({
        next: () => ({ value: 1, done: false }),
        return() {
          closed += 1
          throw new Error('return failed')
        },
      }),
    }
    await expect(mapLimit(items, 1, () => Promise.reject(boom))).rejects.toBe(boom)
    await flush()
    expect(closed).toBe(1)
  })

  it('rejects when fn throws synchronously', async () => {
    const boom = new Error('sync')
    await expect(
      mapLimit([1], 1, () => {
        throw boom
      }),
    ).rejects.toBe(boom)
  })

  it('rejects when the iterator throws, aborting running calls', async () => {
    const boom = new Error('iter')
    let seen: AbortSignal | undefined
    function* gen() {
      yield 0
      throw boom
    }
    const out = mapLimit(gen(), 2, (_n, _i, signal) => {
      seen = signal
      return never<number>()
    })
    await expect(out).rejects.toBe(boom)
    expect(seen!.aborted).toBe(true)
  })
})

describe('mapLimit: abort', () => {
  it('rejects at once when the signal is already aborted, without touching the items', async () => {
    const fn = vi.fn<() => Promise<number>>(async () => 1)
    const items = { [Symbol.iterator]: vi.fn<() => Iterator<number>>(() => [1][Symbol.iterator]()) }
    await expect(mapLimit(items, 1, fn, { signal: AbortSignal.abort('r') })).rejects.toBeInstanceOf(
      AbortError,
    )
    expect(items[Symbol.iterator]).not.toHaveBeenCalled()
    expect(fn).not.toHaveBeenCalled()
  })

  it('rejects with AbortError on abort, aborts running calls and closes the iterator', async () => {
    const c = new AbortController()
    const { items, log } = probe(10)
    const signals: AbortSignal[] = []
    const out = settle(
      mapLimit(
        items,
        3,
        (_n, _i, signal) => {
          signals.push(signal)
          return never<number>()
        },
        { signal: c.signal },
      ),
    )
    await flush()
    c.abort('stop')
    await flush()
    expect(out.error).toBeInstanceOf(AbortError)
    expect((out.error as AbortError).cause).toBe('stop')
    expect(signals).toHaveLength(3)
    expect(signals.every((s) => s.aborted && s.reason === 'stop')).toBe(true)
    expect(log.closed).toBe(true)
  })

  it('stops while waiting for an async iterator and ignores what it yields after', async () => {
    const c = new AbortController()
    let release!: () => void
    const fn = vi.fn<(n: number) => Promise<number>>(async (n) => n)
    async function* gen() {
      yield 0
      await new Promise<void>((r) => (release = r))
      yield 1
    }
    const out = settle(mapLimit(gen(), 1, fn, { signal: c.signal }))
    await flush()
    c.abort()
    release()
    await flush()
    expect(out.error).toBeInstanceOf(AbortError)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('leaves no listeners on a long-lived signal and no unhandled rejections', async () => {
    const c = new AbortController()
    const add = vi.spyOn(c.signal, 'addEventListener')
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (
      globalThis as unknown as {
        process: {
          on(e: string, f: (r: unknown) => void): void
          off(e: string, f: (r: unknown) => void): void
        }
      }
    ).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      for (let i = 0; i < 200; i++) {
        // oxlint-disable-next-line no-await-in-loop -- sequential on purpose
        await mapLimit(
          [0, 1, 2, 3],
          2,
          async (n) => {
            if (i % 2 && n === 2) throw new Error('x')
            if (i % 3 === 0) await flush()
            return n
          },
          { signal: c.signal, stopOnError: i % 4 < 2 },
        ).catch(() => {})
      }
      await new Promise((r) => setTimeout(r, 10))
      expect(add.mock.calls.length).toBe(remove.mock.calls.length)
      expect(unhandled).toEqual([])
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})

describe('mapLimit: properties', () => {
  it('keeps order and the limit for random durations', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: 20 }), { maxLength: 30 }),
        fc.integer({ min: 1, max: 5 }),
        async (durations, limit) => {
          const clock = createTestClock()
          const { fn, stats } = tracked(
            (d: number, i: number) =>
              new Promise<number>((resolve) => clock.setTimeout(() => resolve(i), d)),
          )
          const out = settle(mapLimit(durations, limit, fn))
          await clock.advance(1000)
          expect(out.value).toEqual(durations.map((_, i) => i))
          expect(stats.max).toBeLessThanOrEqual(limit)
        },
      ),
      { numRuns: 100 },
    )
  })
})
