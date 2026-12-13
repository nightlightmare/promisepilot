import * as fc from 'fast-check'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { AbortError, batch, type BatchedFn, type BatchOptions } from '../src/batch/index'
import { TimeoutError } from '../src/core/errors'
import { dedupe } from '../src/timing/dedupe'
import * as root from '../src/index'
import { createTestClock, flush, settle } from './helpers/clock'
import { deferred, type Deferred } from './helpers/deferred'

type Result<K, V> = ReadonlyArray<V | Error> | ReadonlyMap<K, V | Error>

interface Load<K, V> {
  keys: K[]
  signal: AbortSignal
  d: Deferred<Result<K, V>>
}

/** A `loadMany` that records every call and lets the test settle each one. */
function loader<K = string, V = string>() {
  const loads: Load<K, V>[] = []
  const loadMany = vi.fn<(keys: K[], signal: AbortSignal) => Promise<Result<K, V>>>(
    (keys, signal) => {
      const d = deferred<Result<K, V>>()
      loads.push({ keys: [...keys], signal, d })
      return d.promise
    },
  )
  return { loads, loadMany }
}

/** A `loadMany` that answers at once with `fn` applied to every key. */
const echo =
  <K, V>(fn: (k: K) => V | Error) =>
  async (keys: K[]) =>
    keys.map(fn)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('batch: collecting', () => {
  it('collects calls within the window into one loadMany', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { clock })
    const a = settle(load('a'))
    const b = settle(load('b'))
    const c = settle(load('c'))
    expect(loadMany).not.toHaveBeenCalled()
    await clock.advance(0)
    expect(loads.map((l) => l.keys)).toEqual([['a', 'b', 'c']])
    loads[0]!.d.resolve(['A', 'B', 'C'])
    await flush()
    expect([a.value, b.value, c.value]).toEqual(['A', 'B', 'C'])
  })

  it('maxWait 0 (default) dispatches on the next macrotask with real timers', async () => {
    const loadMany = vi.fn<(keys: number[]) => Promise<(number | Error)[]>>(echo((k) => k * 2))
    const load = batch(loadMany)
    const p = Promise.all([load(1), load(2)])
    await Promise.resolve()
    expect(loadMany).not.toHaveBeenCalled()
    expect(await p).toEqual([2, 4])
    expect(loadMany).toHaveBeenCalledTimes(1)
  })

  it('maxWait counts from the first call of a batch; later calls do not extend it', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { maxWait: 10, clock })
    settle(load('a'))
    await clock.advance(6)
    settle(load('b'))
    await clock.advance(3)
    expect(loads).toHaveLength(0)
    await clock.advance(1)
    expect(loads.map((l) => l.keys)).toEqual([['a', 'b']])
    expect(clock.timers).toBe(0)
  })

  it('calls after a dispatch go to a new batch with a new window', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { maxWait: 5, clock })
    settle(load('a'))
    await clock.advance(5)
    settle(load('b'))
    await clock.advance(4)
    expect(loads.map((l) => l.keys)).toEqual([['a']])
    await clock.advance(1)
    expect(loads.map((l) => l.keys)).toEqual([['a'], ['b']])
  })

  it('a full batch (maxSize distinct keys) dispatches at once, without a timer left', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { maxSize: 2, maxWait: 100, clock })
    settle(load('a'))
    settle(load('a'))
    expect(loads).toHaveLength(0)
    settle(load('b'))
    expect(loads.map((l) => l.keys)).toEqual([['a', 'b']])
    expect(clock.timers).toBe(0)
    settle(load('c'))
    expect(clock.timers).toBe(1)
    await clock.advance(100)
    expect(loads.map((l) => l.keys)).toEqual([['a', 'b'], ['c']])
  })

  it('maxSize 1 dispatches every key on its own call', () => {
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { maxSize: 1 })
    settle(load('a'))
    settle(load('b'))
    expect(loads.map((l) => l.keys)).toEqual([['a'], ['b']])
  })

  it('maxSize defaults to 100', () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader<number, number>()
    const load = batch(loadMany, { clock })
    for (let i = 0; i < 250; i++) settle(load(i))
    expect(loads.map((l) => l.keys.length)).toEqual([100, 100])
    expect(clock.timers).toBe(1)
  })

  it('maxSize Infinity never dispatches early', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader<number, number>()
    const load = batch(loadMany, { maxSize: Infinity, clock })
    for (let i = 0; i < 1000; i++) settle(load(i))
    expect(loads).toHaveLength(0)
    await clock.advance(0)
    expect(loads[0]!.keys).toHaveLength(1000)
  })

  it('flush() dispatches the pending batch now and clears its timer', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { maxWait: 50, clock })
    settle(load('a'))
    load.flush()
    expect(loads.map((l) => l.keys)).toEqual([['a']])
    expect(clock.timers).toBe(0)
    load.flush()
    expect(loads).toHaveLength(1)
  })

  it('flush() with nothing pending does nothing', () => {
    const { loadMany } = loader()
    const load = batch(loadMany)
    load.flush()
    expect(loadMany).not.toHaveBeenCalled()
  })

  it('calls made inside loadMany go to the next batch', async () => {
    const clock = createTestClock()
    const seen: string[][] = []
    const load: BatchedFn<string, string> = batch(
      async (keys: string[]) => {
        seen.push(keys)
        if (keys[0] === 'a') void load('inner')
        return keys
      },
      { clock },
    )
    const a = settle(load('a'))
    await clock.advance(0)
    await clock.advance(0)
    expect(seen).toEqual([['a'], ['inner']])
    expect(a.value).toBe('a')
  })
})

describe('batch: dedupe within a batch', () => {
  it('identical keys are sent once and share the result', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { clock })
    const all = [load('a'), load('b'), load('a')].map(settle)
    await clock.advance(0)
    expect(loads[0]!.keys).toEqual(['a', 'b'])
    loads[0]!.d.resolve(['A', 'B'])
    await flush()
    expect(all.map((s) => s.value)).toEqual(['A', 'B', 'A'])
  })

  it('compares keys with SameValueZero by default', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader<unknown, unknown>()
    const load = batch(loadMany, { clock })
    const obj = {}
    for (const k of [Number.NaN, Number.NaN, 0, -0, obj, {}, obj, '1', 1]) settle(load(k))
    await clock.advance(0)
    expect(loads[0]!.keys).toEqual([Number.NaN, 0, obj, {}, '1', 1])
  })

  it('a custom key decides identity; the first caller key is sent', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader<{ id: number }, string>()
    const load = batch(loadMany, { key: (k) => k.id, clock })
    const first = { id: 1 }
    const results = [load(first), load({ id: 1 }), load({ id: 2 })].map(settle)
    await clock.advance(0)
    expect(loads[0]!.keys).toEqual([first, { id: 2 }])
    expect(loads[0]!.keys[0]).toBe(first)
    loads[0]!.d.resolve(['one', 'two'])
    await flush()
    expect(results.map((s) => s.value)).toEqual(['one', 'one', 'two'])
  })

  it('does not cache across batches; compose with dedupe for that', async () => {
    const clock = createTestClock()
    const loadMany = vi.fn<(keys: string[]) => Promise<(string | Error)[]>>(
      echo((k) => k.toUpperCase()),
    )
    const load = batch(loadMany, { clock })
    const p1 = load('a')
    await clock.advance(0)
    expect(await p1).toBe('A')
    const p2 = load('a')
    await clock.advance(0)
    expect(await p2).toBe('A')
    expect(loadMany).toHaveBeenCalledTimes(2)

    const cached = dedupe((k: string) => load(k), { ttl: Infinity, key: (k) => k })
    const p3 = cached('b')
    await clock.advance(0)
    expect(await p3).toBe('B')
    expect(await cached('b')).toBe('B')
    expect(loadMany).toHaveBeenCalledTimes(3)
  })
})

describe('batch: results', () => {
  it('an Error in the array rejects only the callers of that key', async () => {
    const clock = createTestClock()
    const error = new Error('missing b')
    const load = batch(
      echo((k: string) => (k === 'b' ? error : k)),
      { clock },
    )
    const [a, b1, b2] = [load('a'), load('b'), load('b')].map(settle)
    await clock.advance(0)
    await flush()
    expect(a!.value).toBe('a')
    expect(b1!.error).toBe(error)
    expect(b2!.error).toBe(error)
  })

  it('an Error subclass in place of a value rejects too', async () => {
    const clock = createTestClock()
    const load = batch(async () => [new TypeError('bad')], { clock })
    const r = settle(load('a'))
    await clock.advance(0)
    await flush()
    expect(r.error).toBeInstanceOf(TypeError)
  })

  it('a length mismatch rejects every caller of that batch with a clear TypeError', async () => {
    const clock = createTestClock()
    const load = batch(async () => ['only one'], { clock })
    const all = [load('a'), load('b'), load('a')].map(settle)
    await clock.advance(0)
    await flush()
    for (const r of all) {
      expect(r.error).toBeInstanceOf(TypeError)
      expect((r.error as Error).message).toBe(
        'batch: loadMany must return a Map or an array of 2 values',
      )
    }
  })

  it('a Map result is read by key; a missing key rejects only that caller', async () => {
    const clock = createTestClock()
    const load = batch(
      async (keys: string[]) => new Map(keys.filter((k) => k !== 'b').map((k) => [k, k + '!'])),
      { clock },
    )
    const [a, b, c] = [load('a'), load('b'), load('c')].map(settle)
    await clock.advance(0)
    await flush()
    expect(a!.value).toBe('a!')
    expect(c!.value).toBe('c!')
    expect(b!.error).toBeInstanceOf(Error)
    expect((b!.error as Error).message).toBe('batch: no result for a key')
  })

  it('a Map entry with value undefined resolves with undefined; an Error rejects', async () => {
    const clock = createTestClock()
    const error = new Error('nope')
    const load = batch(
      async () =>
        new Map<string, string | undefined | Error>([
          ['a', undefined],
          ['b', error],
        ]),
      { clock },
    )
    const [a, b] = [load('a'), load('b')].map(settle)
    await clock.advance(0)
    await flush()
    expect(a!.state).toBe('fulfilled')
    expect(a!.value).toBeUndefined()
    expect(b!.error).toBe(error)
  })

  it('a Map is looked up with the key that was sent (the first caller key)', async () => {
    const clock = createTestClock()
    const load = batch(async (keys: { id: number }[]) => new Map(keys.map((k) => [k, k.id * 10])), {
      key: (k) => k.id,
      clock,
    })
    const all = [load({ id: 1 }), load({ id: 1 })].map(settle)
    await clock.advance(0)
    await flush()
    expect(all.map((r) => r.value)).toEqual([10, 10])
  })

  it('a result that is neither an array nor a Map rejects every caller with a TypeError', async () => {
    const clock = createTestClock()
    for (const bad of [undefined, null, { length: 1 }, new Set(['a'])]) {
      const load = batch(async () => bad as unknown as string[], { clock })
      const r = settle(load('a'))
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      await clock.advance(0)
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      await flush()
      expect(r.error).toBeInstanceOf(TypeError)
      expect((r.error as Error).message).toBe(
        'batch: loadMany must return a Map or an array of 1 values',
      )
    }
  })

  it('a rejecting loadMany rejects every caller with its error', async () => {
    const clock = createTestClock()
    const error = new Error('down')
    const load = batch(() => Promise.reject(error), { clock })
    const all = [load('a'), load('b'), load('a')].map(settle)
    await clock.advance(0)
    await flush()
    expect(all.map((r) => r.error)).toEqual([error, error, error])
  })

  it('a loadMany that throws synchronously rejects every caller', async () => {
    const clock = createTestClock()
    const error = new Error('sync')
    const load = batch(
      () => {
        throw error
      },
      { clock },
    )
    const r = settle(load('a'))
    await clock.advance(0)
    await flush()
    expect(r.error).toBe(error)
  })

  it('a throwing key function rejects that caller and leaves no empty batch behind', async () => {
    const clock = createTestClock()
    const { loadMany } = loader()
    const error = new Error('key')
    const load = batch(loadMany, {
      key: () => {
        throw error
      },
      clock,
    })
    await expect(load('a')).rejects.toBe(error)
    expect(clock.timers).toBe(0)
    await clock.runAll()
    expect(loadMany).not.toHaveBeenCalled()
  })
})

describe('batch: abort', () => {
  it('an already aborted signal rejects at once and never starts work', async () => {
    const clock = createTestClock()
    const { loadMany } = loader()
    const load = batch(loadMany, { clock, maxSize: 1 })
    const reason = new Error('why')
    const signal = AbortSignal.abort(reason)
    const add = vi.spyOn(signal, 'addEventListener')
    const keyFn = vi.fn<(k: string) => string>((k) => k)
    const keyed = batch(loadMany, { clock, key: keyFn, maxSize: 1 })
    for (const fn of [load, keyed]) {
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      const error = await fn('a', { signal }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(AbortError)
      expect((error as AbortError).cause).toBe(reason)
    }
    expect(keyFn).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
    expect(clock.timers).toBe(0)
    await clock.runAll()
    expect(loadMany).not.toHaveBeenCalled()
  })

  it('passes a TimeoutError reason through, like the rest of the library', async () => {
    const load = batch(loader().loadMany)
    const reason = new TimeoutError()
    await expect(load('a', { signal: AbortSignal.abort(reason) })).rejects.toBe(reason)
  })

  it('a caller aborted before dispatch is removed from the pending batch', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { maxWait: 10, clock })
    const c = new AbortController()
    const a = settle(load('a', { signal: c.signal }))
    const b = settle(load('b'))
    c.abort()
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    await clock.advance(10)
    expect(loads.map((l) => l.keys)).toEqual([['b']])
    loads[0]!.d.resolve(['B'])
    await flush()
    expect(b.value).toBe('B')
  })

  it('a key stays in the batch while another caller of it is still waiting', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { clock })
    const c = new AbortController()
    const a1 = settle(load('a', { signal: c.signal }))
    const a2 = settle(load('a'))
    c.abort()
    await clock.advance(0)
    expect(loads[0]!.keys).toEqual(['a'])
    loads[0]!.d.resolve(['A'])
    await flush()
    expect(a1.error).toBeInstanceOf(AbortError)
    expect(a2.value).toBe('A')
  })

  it('when every caller aborts before dispatch, no loadMany runs and no timer is left', async () => {
    const clock = createTestClock()
    const { loadMany } = loader()
    const load = batch(loadMany, { maxWait: 10, clock })
    const c = new AbortController()
    const all = [load('a', { signal: c.signal }), load('b', { signal: c.signal })].map(settle)
    expect(clock.timers).toBe(1)
    c.abort()
    expect(clock.timers).toBe(0)
    load.flush()
    await clock.runAll()
    expect(loadMany).not.toHaveBeenCalled()
    await flush()
    expect(all.every((r) => r.error instanceof AbortError)).toBe(true)
    // The next call starts a fresh batch.
    settle(load('c'))
    await clock.advance(10)
    expect(loadMany).toHaveBeenCalledWith(['c'], expect.any(AbortSignal))
  })

  it('aborting a removed key frees room under maxSize', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { maxSize: 2, clock })
    const c = new AbortController()
    settle(load('a', { signal: c.signal }))
    c.abort()
    settle(load('b'))
    expect(loads).toHaveLength(0)
    settle(load('c'))
    expect(loads.map((l) => l.keys)).toEqual([['b', 'c']])
  })

  it('a caller aborted after dispatch rejects at once; the others still get results', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { clock })
    const c = new AbortController()
    const a = settle(load('a', { signal: c.signal }))
    const b = settle(load('b'))
    await clock.advance(0)
    c.abort('stop')
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect((a.error as AbortError).cause).toBe('stop')
    expect(loads[0]!.signal.aborted).toBe(false)
    loads[0]!.d.resolve(['A', 'B'])
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect(b.value).toBe('B')
  })

  it('the batch signal aborts only when every caller of the batch has aborted', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { clock })
    const ctrls = [new AbortController(), new AbortController(), new AbortController()]
    const all = ['a', 'a', 'b'].map((k, i) => settle(load(k, { signal: ctrls[i]!.signal })))
    await clock.advance(0)
    const { signal } = loads[0]!
    ctrls[0]!.abort()
    ctrls[2]!.abort()
    await flush()
    expect(signal.aborted).toBe(false)
    expect(all[1]!.state).toBe('pending')
    ctrls[1]!.abort('last')
    expect(signal.aborted).toBe(true)
    expect(signal.reason).toBeInstanceOf(AbortError)
    expect((signal.reason as AbortError).cause).toBe('last')
    await flush()
    expect(all.every((r) => r.error instanceof AbortError)).toBe(true)
    // A late result is ignored.
    loads[0]!.d.resolve(['A', 'B'])
    await flush()
  })

  it('callers without a signal keep the batch signal alive', async () => {
    const clock = createTestClock()
    const { loads, loadMany } = loader()
    const load = batch(loadMany, { clock })
    const c = new AbortController()
    settle(load('a', { signal: c.signal }))
    settle(load('b'))
    await clock.advance(0)
    c.abort()
    expect(loads[0]!.signal.aborted).toBe(false)
  })

  it('aborting after the caller settled changes nothing', async () => {
    const clock = createTestClock()
    const load = batch(
      echo((k: string) => k),
      { clock },
    )
    const c = new AbortController()
    const p = load('a', { signal: c.signal })
    await clock.advance(0)
    expect(await p).toBe('a')
    c.abort()
  })

  it('removes every abort listener it added (10 000 calls on one long-lived signal)', async () => {
    const clock = createTestClock()
    const load = batch(
      echo((k: number) => (k % 3 ? k : new Error('odd'))),
      { maxSize: 7, clock },
    )
    const c = new AbortController()
    const add = vi.spyOn(c.signal, 'addEventListener')
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    for (let i = 0; i < 100; i++) {
      const all = Array.from({ length: 100 }, (_, j) =>
        load(i * 100 + j, { signal: c.signal }).catch(() => {}),
      )
      // oxlint-disable-next-line no-await-in-loop -- one round at a time
      await clock.advance(0)
      // oxlint-disable-next-line no-await-in-loop -- one round at a time
      await Promise.all(all)
    }
    expect(add).toHaveBeenCalledTimes(10_000)
    expect(remove).toHaveBeenCalledTimes(10_000)
  })

  it('removes the listeners of callers whose batch failed', async () => {
    const clock = createTestClock()
    const load = batch(() => Promise.reject(new Error('x')), { clock })
    const c = new AbortController()
    const add = vi.spyOn(c.signal, 'addEventListener')
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    const all = [load('a', { signal: c.signal }), load('b', { signal: c.signal })].map((p) =>
      p.catch(() => {}),
    )
    await clock.advance(0)
    await Promise.all(all)
    expect(add).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledTimes(2)
  })
})

describe('batch: validation', () => {
  it.each([0, -1, 1.5, Number.NaN, -Infinity])('rejects maxSize %s', (maxSize) => {
    expect(() => batch(loader().loadMany, { maxSize })).toThrow(new RangeError('Invalid maxSize'))
  })

  it.each([-1, Number.NaN, Infinity])('rejects maxWait %s', (maxWait) => {
    expect(() => batch(loader().loadMany, { maxWait })).toThrow(new RangeError('Invalid maxWait'))
  })
})

describe('batch: types', () => {
  it('infers keys and values from loadMany', () => {
    const fromArray = batch(async (keys: string[]) => keys.map((k) => k.length))
    expectTypeOf(fromArray).toEqualTypeOf<BatchedFn<string, number>>()
    expectTypeOf(fromArray).parameter(0).toEqualTypeOf<string>()
    expectTypeOf(fromArray).toBeCallableWith('a', { signal: new AbortController().signal })
    expectTypeOf(fromArray('a')).toEqualTypeOf<Promise<number>>()
    expectTypeOf(fromArray.flush).toEqualTypeOf<() => void>()

    const withErrors = batch(async (keys: number[]) => keys.map((k) => (k ? `${k}` : new Error())))
    expectTypeOf(withErrors(1)).toEqualTypeOf<Promise<string>>()

    const fromMap = batch(async (keys: number[]) => new Map(keys.map((k) => [k, { id: k }])))
    expectTypeOf(fromMap(1)).toEqualTypeOf<Promise<{ id: number }>>()

    expectTypeOf<BatchOptions<{ id: number }>['key']>().toEqualTypeOf<
      ((k: { id: number }) => unknown) | undefined
    >()
    // @ts-expect-error -- the key type comes from loadMany
    void fromArray(1).catch(() => {})
  })

  it('is re-exported from the root entry', () => {
    expect(root.batch).toBe(batch)
    expectTypeOf<root.BatchedFn<string, number>>().toEqualTypeOf<BatchedFn<string, number>>()
    expectTypeOf<root.BatchOptions<string>>().toEqualTypeOf<BatchOptions<string>>()
  })
})

describe('batch: properties', () => {
  it('every caller settles once with the value of its key, and each batch holds distinct keys', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            key: fc.integer({ min: 0, max: 9 }),
            gap: fc.integer({ min: 0, max: 4 }),
            abortAt: fc.option(fc.integer({ min: 0, max: 12 }), { nil: undefined }),
          }),
          { maxLength: 40 },
        ),
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 0, max: 5 }),
        async (calls, maxSize, maxWait) => {
          const clock = createTestClock()
          const batches: number[][] = []
          const load = batch(
            (keys: number[], signal: AbortSignal) => {
              batches.push(keys)
              return new Promise<(number | Error)[]>((resolve, reject) => {
                const t = clock.setTimeout(
                  () => resolve(keys.map((k) => (k === 7 ? new Error('7') : k * 10))),
                  3,
                )
                signal.addEventListener('abort', () => {
                  clock.clearTimeout(t)
                  reject(signal.reason)
                })
              })
            },
            { maxSize, maxWait, clock },
          )
          const results: ReturnType<typeof settle<number>>[] = []
          for (const { key, gap, abortAt } of calls) {
            let signal: AbortSignal | undefined
            if (abortAt !== undefined) {
              const c = new AbortController()
              signal = c.signal
              clock.setTimeout(() => c.abort(), abortAt)
            }
            results.push(settle(load(key, signal ? { signal } : {})))
            // oxlint-disable-next-line no-await-in-loop -- time moves between calls
            await clock.advance(gap)
          }
          await clock.runAll()
          await flush()
          for (const keys of batches) {
            expect(new Set(keys).size).toBe(keys.length)
            expect(keys.length).toBeLessThanOrEqual(maxSize)
            expect(keys.length).toBeGreaterThan(0)
          }
          calls.forEach(({ key, abortAt }, i) => {
            const r = results[i]!
            // Fulfilled with its value, rejected by its key's Error, or aborted by its own signal.
            const expected =
              r.state === 'fulfilled'
                ? r.value === key * 10
                : r.error instanceof AbortError
                  ? abortAt !== undefined
                  : r.state === 'rejected' && key === 7
            expect(expected).toBe(true)
          })
          expect(clock.timers).toBe(0)
        },
      ),
    )
  })
})

interface NodeLikeProcess {
  on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
}

describe('batch: reliability', () => {
  it('produces no unhandled rejections on any cancellation path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (globalThis as unknown as { process: NodeLikeProcess }).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      const handled: Promise<unknown>[] = []
      const call = (p: Promise<unknown>) => handled.push(p.catch((e: unknown) => e))
      const rejecting = batch(
        (_: string[], signal: AbortSignal) =>
          new Promise<string[]>((_res, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason))
            clock.setTimeout(() => reject(new Error('late')), 20)
          }),
        { clock },
      )
      const ctrls = Array.from({ length: 4 }, () => new AbortController())
      call(rejecting('a', { signal: AbortSignal.abort() })) // aborted before the call
      call(rejecting('a', { signal: ctrls[0]!.signal })) // aborted while pending
      ctrls[0]!.abort()
      call(rejecting('b', { signal: ctrls[1]!.signal })) // aborted after dispatch, batch aborts
      await clock.advance(0)
      ctrls[1]!.abort()
      call(rejecting('c', { signal: ctrls[2]!.signal })) // aborted after dispatch, batch fails late
      call(rejecting('d'))
      await clock.advance(0)
      ctrls[2]!.abort()
      const bad = batch(async () => ['x'], { clock }) // length mismatch
      call(bad('a'))
      call(bad('b', { signal: ctrls[3]!.signal }))
      await clock.advance(0)
      ctrls[3]!.abort()
      await clock.advance(50)
      await Promise.all(handled)
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})
