import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import * as cacheEntry from '../src/cache/index'
import {
  memoizeAsync,
  type CacheStatus,
  type MemoizedFn,
  type MemoizeOptions,
} from '../src/cache/memoize'
import { AbortError, TimeoutError } from '../src/core/errors'
import * as root from '../src/index'
import { debounceAsync } from '../src/timing/debounce'
import { latest } from '../src/timing/latest'
import { createTestClock, flush, settle, type TestClock } from './helpers/clock'
import { recorder } from './helpers/deferred'

let clocks: TestClock[] = []
afterEach(() => {
  // No timer is ever scheduled by memoizeAsync.
  const pending = clocks.map((clock) => clock.timers)
  clocks = []
  if (pending.some(Boolean)) throw new Error(`timers pending: ${pending.join(', ')}`)
})

/** A memoized recorder on a manual clock: the test settles every call of `fn` by hand. */
function setup<T = string>(opts: Omit<MemoizeOptions<unknown[]>, 'clock'> = {}) {
  const clock = createTestClock()
  clocks.push(clock)
  const { fn, calls } = recorder<T>()
  const m = memoizeAsync(fn as (...args: [...unknown[], AbortSignal]) => Promise<T>, {
    ...opts,
    clock,
  })
  /** Moves the manual clock (no timers are involved, so this only changes `now()`). */
  const at = (ms: number) => clock.advance(ms)
  return { clock, calls, m, at }
}

/** Puts a settled value for `args` into the cache: calls, resolves, waits. */
async function warm<T>(
  m: MemoizedFn<unknown[], T>,
  calls: { d: { resolve(v: T): void } }[],
  value: T,
  ...args: unknown[]
) {
  const p = m(...args)
  await flush()
  calls.at(-1)!.d.resolve(value)
  expect(await p).toBe(value)
}

/** Counts the walks over a `Map` (a sweep) during the synchronous part of each call. */
function countSweeps() {
  const walk = Map.prototype[Symbol.iterator]
  let on = false
  let n = 0
  const spy = vi.spyOn(Map.prototype, Symbol.iterator).mockImplementation(function (
    this: Map<unknown, unknown>,
  ) {
    if (on) n++
    return walk.call(this)
  })
  return {
    call<R>(f: () => R): R {
      on = true
      try {
        return f()
      } finally {
        on = false
      }
    },
    get n() {
      return n
    },
    restore: () => spy.mockRestore(),
  }
}

describe('memoizeAsync: states', () => {
  it('calls fn for a missing key and resolves fresh values without a call', async () => {
    const { calls, m, at } = setup({ ttl: 100 })
    await warm(m, calls, 'A', 'a')
    expect(m.status('a')).toBe('fresh')
    await at(99)
    expect(await m('a')).toBe('A')
    expect(calls).toHaveLength(1)
    expect(m.status('b')).toBeUndefined()
  })

  it('passes the arguments and a fresh shared signal to fn', async () => {
    const { calls, m } = setup()
    void m(1, 'x')
    await flush()
    expect(calls[0]!.args).toEqual([1, 'x'])
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal)
    expect(calls[0]!.signal.aborted).toBe(false)
    calls[0]!.d.resolve('v')
  })

  it('without staleWhileRevalidate, a value is expired at exactly ttl ms', async () => {
    const { calls, m, at } = setup({ ttl: 100 })
    await warm(m, calls, 'A', 'a')
    await at(100)
    expect(m.status('a')).toBeUndefined()
    const p = settle(m('a'))
    await flush()
    expect(calls).toHaveLength(2)
    expect(m.status('a')).toBe('pending')
    calls[1]!.d.resolve('B')
    await flush()
    expect(p.value).toBe('B')
    expect(m.status('a')).toBe('fresh')
  })

  it('serves a stale value at once and starts one background refresh', async () => {
    const { calls, m, at } = setup({ ttl: 100, staleWhileRevalidate: 50 })
    await warm(m, calls, 'A', 'a')
    await at(100)
    expect(m.status('a')).toBe('stale')
    expect(await m('a')).toBe('A')
    expect(await m('a')).toBe('A')
    await flush()
    // A burst of stale calls makes one refresh; the key stays stale while it runs.
    expect(calls).toHaveLength(2)
    expect(m.status('a')).toBe('stale')
    calls[1]!.d.resolve('B')
    await flush()
    expect(m.status('a')).toBe('fresh')
    expect(await m('a')).toBe('B')
    expect(calls).toHaveLength(2)
  })

  it('a refreshed value is fresh for ttl from when the refresh settled', async () => {
    const { calls, m, at } = setup({ ttl: 100, staleWhileRevalidate: 50 })
    await warm(m, calls, 'A', 'a')
    await at(120)
    void m('a')
    await at(20)
    calls[1]!.d.resolve('B')
    await flush()
    await at(99)
    expect(m.status('a')).toBe('fresh')
    await at(1)
    expect(m.status('a')).toBe('stale')
  })

  it('the refresh gets the stale caller’s arguments and a signal of its own', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 10, key: () => 'k' })
    await warm(m, calls, 'A', 1)
    await at(10)
    expect(await m(2)).toBe('A')
    await flush()
    expect(calls[1]!.args).toEqual([2])
    expect(calls[1]!.signal).not.toBe(calls[0]!.signal)
    calls[1]!.d.resolve('B')
    await flush()
  })

  it('a value is expired at ttl + staleWhileRevalidate ms', async () => {
    const { calls, m, at } = setup({ ttl: 100, staleWhileRevalidate: 50 })
    await warm(m, calls, 'A', 'a')
    await at(149)
    expect(m.status('a')).toBe('stale')
    await at(1)
    expect(m.status('a')).toBeUndefined()
    const p = settle(m('a'))
    await flush()
    expect(p.state).toBe('pending')
    calls[1]!.d.resolve('B')
    await flush()
    expect(p.value).toBe('B')
  })

  it('when the value expires during its refresh, callers join the refresh', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 10 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    void m('a')
    await at(10)
    expect(m.status('a')).toBe('pending')
    const p = settle(m('a'))
    await flush()
    expect(calls).toHaveLength(2)
    calls[1]!.d.resolve('B')
    await flush()
    expect(p.value).toBe('B')
  })

  it('ttl: 0 without staleWhileRevalidate only joins concurrent calls', async () => {
    const { calls, m } = setup({ ttl: 0 })
    const a = settle(m('a'))
    const b = settle(m('a'))
    await flush()
    expect(calls).toHaveLength(1)
    calls[0]!.d.resolve('A')
    await flush()
    expect([a.value, b.value]).toEqual(['A', 'A'])
    expect(m.status('a')).toBeUndefined()
    void m('a')
    await flush()
    expect(calls).toHaveLength(2)
    calls[1]!.d.resolve('B')
    await flush()
    expect(m.size).toBe(0)
  })

  it('ttl: 0 with staleWhileRevalidate serves every value stale and refreshes it', async () => {
    const { calls, m, at } = setup({ ttl: 0, staleWhileRevalidate: 100 })
    await warm(m, calls, 'A', 'a')
    expect(m.status('a')).toBe('stale')
    expect(await m('a')).toBe('A')
    await flush()
    expect(calls).toHaveLength(2)
    calls[1]!.d.resolve('B')
    await flush()
    expect(await m('a')).toBe('B')
    await flush()
    expect(calls).toHaveLength(3)
    await at(100)
    expect(m.status('a')).toBe('pending')
    calls[2]!.d.resolve('C')
    await flush()
  })

  it('accepts Infinity for every option', async () => {
    const { calls, m, at } = setup({
      ttl: Infinity,
      staleWhileRevalidate: Infinity,
      maxKeys: Infinity,
    })
    await warm(m, calls, 'A', 'a')
    await at(1e12)
    expect(m.status('a')).toBe('fresh')
    for (let i = 0; i < 2000; i++) void m(i)
    await flush()
    for (const c of calls.slice(1)) c.d.resolve('x')
    await flush()
    expect(m.size).toBe(2001)

    const stale = setup({ ttl: 5, staleWhileRevalidate: Infinity })
    await warm(stale.m, stale.calls, 'A', 'a')
    await stale.at(1e12)
    expect(stale.m.status('a')).toBe('stale')
    expect(await stale.m('a')).toBe('A')
    await flush()
    stale.calls[1]!.d.resolve('B')
    await flush()
  })

  it('a synchronous return or throw of fn becomes the result', async () => {
    const clock = createTestClock()
    clocks.push(clock)
    const boom = new Error('sync')
    const m = memoizeAsync(
      ((n: number) => {
        if (n) throw boom
        return 'zero'
      }) as unknown as (n: number) => Promise<string>,
      { clock },
    )
    expect(await m(0)).toBe('zero')
    await expect(m(1)).rejects.toBe(boom)
    expect(m.status(1)).toBeUndefined()
  })

  it('does not forward this', async () => {
    let self: unknown = 'unset'
    const m = memoizeAsync(async function (this: unknown) {
      // oxlint-disable-next-line no-this-alias -- the test reads `this`
      self = this
      return 1
    })
    await m.call({ x: 1 })
    expect(self).toBeUndefined()
  })

  it('a recursive call with the same key joins itself and never settles (documented)', async () => {
    const clock = createTestClock()
    clocks.push(clock)
    const inner: Promise<number>[] = []
    const m: MemoizedFn<[number], number> = memoizeAsync(
      (n: number): Promise<number> => {
        const p = m(n)
        inner.push(p)
        return p
      },
      { clock },
    )
    const outer = settle(m(1))
    // Guard: give it plenty of turns of the event loop, then check it is still pending.
    // oxlint-disable-next-line no-await-in-loop -- one turn at a time
    for (let i = 0; i < 20; i++) await flush()
    expect(outer.state).toBe('pending')
    expect(inner).toHaveLength(1)
    expect(m.status(1)).toBe('pending')
  })
})

describe('memoizeAsync: keys', () => {
  it('the trailing signal is never part of the key and fn never gets it', async () => {
    const { calls, m } = setup()
    const c = new AbortController()
    const a = settle(m('a', c.signal))
    const b = settle(m('a'))
    const d = settle(m('a', new AbortController().signal))
    await flush()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.args).toEqual(['a'])
    expect(calls[0]!.signal).not.toBe(c.signal)
    calls[0]!.d.resolve('A')
    await flush()
    expect([a.value, b.value, d.value]).toEqual(['A', 'A', 'A'])
    expect(m.status('a', c.signal as never)).toBe('fresh')
    m.delete('a', c.signal as never)
    expect(m.status('a')).toBeUndefined()
  })

  it('a last argument that is not an AbortSignal is an ordinary argument', async () => {
    const { calls, m } = setup()
    const fake = { aborted: false, addEventListener() {}, removeEventListener() {} }
    void m('a', fake)
    void m('a')
    await flush()
    expect(calls).toHaveLength(2)
    expect(calls[0]!.args).toEqual(['a', fake])
    for (const c of calls) c.d.resolve('x')
    await flush()
  })

  it('a custom key may return any Map key (SameValueZero)', async () => {
    const { calls, m } = setup({ key: (o) => o })
    const o1 = { id: 1 }
    await warm(m, calls, 'A', o1)
    expect(await m(o1)).toBe('A')
    void m({ id: 1 })
    await flush()
    expect(calls).toHaveLength(2)
    calls[1]!.d.resolve('B')
    await flush()

    const z = setup({ key: (n) => n })
    await warm(z.m, z.calls, 'zero', 0)
    expect(await z.m(-0)).toBe('zero')
    await warm(z.m, z.calls, 'nan', NaN)
    expect(await z.m(NaN)).toBe('nan')
    expect(z.calls).toHaveLength(2)
  })

  it('a key that throws rejects the call; nothing is called or stored', async () => {
    const boom = new Error('key')
    const { calls, m } = setup({
      key: () => {
        throw boom
      },
    })
    let p: Promise<unknown> | undefined
    expect(() => (p = m('a'))).not.toThrow()
    await expect(p).rejects.toBe(boom)
    expect(calls).toHaveLength(0)
    expect(m.size).toBe(0)
  })

  it('the default key rejects arguments JSON.stringify cannot serialize', async () => {
    const { calls, m } = setup()
    await expect(m(1n)).rejects.toBeInstanceOf(TypeError)
    const cyclic: { self?: unknown } = {}
    cyclic.self = cyclic
    await expect(m(cyclic)).rejects.toBeInstanceOf(TypeError)
    expect(calls).toHaveLength(0)
  })

  it('the default key is JSON.stringify of the arguments', async () => {
    const { calls, m } = setup()
    await warm(m, calls, 'A', { a: 1 }, [2])
    expect(await m({ a: 1 }, [2])).toBe('A')
    void m({ a: 1 }, [3])
    await flush()
    expect(calls).toHaveLength(2)
    calls[1]!.d.resolve('B')
    await flush()
  })
})

describe('memoizeAsync: deduplication and caller signals', () => {
  it('joins concurrent calls of a key; fn gets the first caller’s arguments', async () => {
    const { calls, m } = setup({ key: () => 'k' })
    const a = settle(m(1))
    const b = settle(m(2))
    await flush()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.args).toEqual([1])
    calls[0]!.d.resolve('A')
    await flush()
    expect([a.value, b.value]).toEqual(['A', 'A'])
  })

  it('an aborted caller rejects at once; the call goes on for the others', async () => {
    const { calls, m } = setup()
    const c = new AbortController()
    const a = settle(m('a', c.signal))
    const b = settle(m('a', new AbortController().signal))
    await flush()
    const reason = new Error('why')
    c.abort(reason)
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect((a.error as Error).cause).toBe(reason)
    expect(calls[0]!.signal.aborted).toBe(false)
    expect(m.status('a')).toBe('pending')
    calls[0]!.d.resolve('A')
    await flush()
    expect(b.value).toBe('A')
    expect(m.status('a')).toBe('fresh')
  })

  it('our AbortError and TimeoutError reasons pass through', async () => {
    const { calls, m } = setup()
    const c1 = new AbortController()
    const c2 = new AbortController()
    const a = settle(m('a', c1.signal))
    const b = settle(m('a', c2.signal))
    const keep = settle(m('a'))
    await flush()
    const ours = new AbortError('mine')
    const timeout = new TimeoutError()
    c1.abort(ours)
    c2.abort(timeout)
    await flush()
    expect(a.error).toBe(ours)
    expect(b.error).toBe(timeout)
    calls[0]!.d.resolve('A')
    await flush()
    expect(keep.value).toBe('A')
  })

  it('cancels the call when the last waiter leaves: shared signal aborted, key released, late result ignored', async () => {
    const { calls, m } = setup()
    const c1 = new AbortController()
    const c2 = new AbortController()
    const a = settle(m('a', c1.signal))
    const b = settle(m('a', c2.signal))
    await flush()
    c1.abort()
    await flush()
    expect(calls[0]!.signal.aborted).toBe(false)
    c2.abort()
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect(b.error).toBeInstanceOf(AbortError)
    expect(calls[0]!.signal.aborted).toBe(true)
    // With the last caller's AbortError.
    expect(calls[0]!.signal.reason).toBe(b.error)
    expect(m.status('a')).toBeUndefined()
    expect(m.size).toBe(0)
    // The next call starts afresh; the cancelled call's late result is never stored.
    const c = settle(m('a'))
    await flush()
    expect(calls).toHaveLength(2)
    calls[0]!.d.resolve('late')
    await flush()
    expect(m.status('a')).toBe('pending')
    calls[1]!.d.resolve('B')
    await flush()
    expect(c.value).toBe('B')
    expect(await m('a')).toBe('B')
  })

  it('a cancelled call’s late error is ignored', async () => {
    const { calls, m } = setup()
    const c = new AbortController()
    const a = settle(m('a', c.signal))
    await flush()
    c.abort()
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    calls[0]!.d.reject(new Error('late'))
    await flush()
    expect(m.size).toBe(0)
  })

  it('a caller without a signal never leaves: the call is not cancelled', async () => {
    const { calls, m } = setup()
    const c = new AbortController()
    const a = settle(m('a'))
    const b = settle(m('a', c.signal))
    await flush()
    c.abort()
    await flush()
    expect(b.error).toBeInstanceOf(AbortError)
    expect(calls[0]!.signal.aborted).toBe(false)
    calls[0]!.d.resolve('A')
    await flush()
    expect(a.value).toBe('A')
    expect(m.status('a')).toBe('fresh')
  })

  it('removes the listener of a caller whose call settled or who aborted', async () => {
    const { calls, m } = setup()
    const c = new AbortController()
    const added: unknown[] = []
    const removed: unknown[] = []
    const add = c.signal.addEventListener.bind(c.signal)
    const remove = c.signal.removeEventListener.bind(c.signal)
    c.signal.addEventListener = (...x: Parameters<typeof add>) => (added.push(x[1]), add(...x))
    c.signal.removeEventListener = (...x: Parameters<typeof remove>) => (
      removed.push(x[1]),
      remove(...x)
    )
    const a = settle(m('a', c.signal))
    await flush()
    calls[0]!.d.resolve('A')
    await flush()
    expect(a.value).toBe('A')
    expect(removed).toEqual(added)
    const b = settle(m('b', c.signal))
    await flush()
    c.abort()
    await flush()
    expect(b.error).toBeInstanceOf(AbortError)
    expect(added).toHaveLength(2)
    expect(removed).toEqual(added)
  })

  it('an already aborted signal rejects before anything: no call, no join, even when fresh', async () => {
    const { calls, m } = setup()
    const aborted = AbortSignal.abort('r')
    const a = settle(m('a', aborted))
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect((a.error as Error).cause).toBe('r')
    expect(calls).toHaveLength(0)
    expect(m.size).toBe(0)
    const p = settle(m('a'))
    await flush()
    await expect(m('a', aborted)).rejects.toBeInstanceOf(AbortError)
    calls[0]!.d.resolve('A')
    await flush()
    expect(p.value).toBe('A')
    await expect(m('a', aborted)).rejects.toBeInstanceOf(AbortError)
    expect(calls).toHaveLength(1)
  })

  it('an already aborted signal does not touch LRU', async () => {
    const { calls, m } = setup({ maxKeys: 2 })
    await warm(m, calls, 'A', 'a')
    await warm(m, calls, 'B', 'b')
    await expect(m('a', AbortSignal.abort())).rejects.toBeInstanceOf(AbortError)
    await warm(m, calls, 'C', 'c')
    // 'a' was the least recently used: the aborted call did not count as use.
    expect(m.status('a')).toBeUndefined()
    expect(m.status('b')).toBe('fresh')
  })

  it('a stale caller never waits, whatever its signal does', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 10 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    const c = new AbortController()
    expect(await m('a', c.signal)).toBe('A')
    c.abort()
    await flush()
    expect(calls[1]!.signal.aborted).toBe(false)
    calls[1]!.d.resolve('B')
    await flush()
  })

  it('callers who join a background refresh may leave without cancelling it', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 10 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    void m('a')
    await at(10)
    const c = new AbortController()
    const joined = settle(m('a', c.signal))
    await flush()
    c.abort()
    await flush()
    expect(joined.error).toBeInstanceOf(AbortError)
    expect(calls[1]!.signal.aborted).toBe(false)
    expect(m.status('a')).toBe('pending')
    calls[1]!.d.resolve('B')
    await flush()
    expect(m.status('a')).toBe('fresh')
  })
})

describe('memoizeAsync: errors', () => {
  it('errors are never cached: every waiter rejects, the next call tries again', async () => {
    const { calls, m } = setup()
    const boom = new Error('boom')
    const a = settle(m('a'))
    const b = settle(m('a', new AbortController().signal))
    await flush()
    calls[0]!.d.reject(boom)
    await flush()
    expect(a.error).toBe(boom)
    expect(b.error).toBe(boom)
    expect(m.status('a')).toBeUndefined()
    expect(m.size).toBe(0)
    const c = settle(m('a'))
    await flush()
    expect(calls).toHaveLength(2)
    calls[1]!.d.resolve('A')
    await flush()
    expect(c.value).toBe('A')
  })

  it('a failed refresh is swallowed; the stale value stays until its expiry and may refresh again', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 20 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    expect(await m('a')).toBe('A')
    await flush()
    calls[1]!.d.reject(new Error('refresh failed'))
    await flush()
    expect(m.status('a')).toBe('stale')
    expect(await m('a')).toBe('A')
    await flush()
    expect(calls).toHaveLength(3)
    calls[2]!.d.reject(new Error('again'))
    await flush()
    await at(20)
    expect(m.status('a')).toBeUndefined()
  })

  it('a refresh that fails after the value expired releases the key', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 10 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    void m('a')
    await at(10)
    // A lazy check (a call of another key sweeps) drops the expired value of the refreshing key.
    void m('b')
    await flush()
    calls[1]!.d.reject(new Error('x'))
    await flush()
    expect(m.status('a')).toBeUndefined()
    calls[2]!.d.resolve('B')
    await flush()
    expect(m.size).toBe(1)
  })
})

describe('memoizeAsync: maxKeys', () => {
  it('drops settled entries least recently used first', async () => {
    const { calls, m } = setup({ maxKeys: 2 })
    await warm(m, calls, 'A', 'a')
    await warm(m, calls, 'B', 'b')
    // A hit counts as use.
    expect(await m('a')).toBe('A')
    await warm(m, calls, 'C', 'c')
    expect(m.status('b')).toBeUndefined()
    expect(m.status('a')).toBe('fresh')
    expect(m.status('c')).toBe('fresh')
    expect(m.size).toBe(2)
  })

  it('status, delete of another key and size do not count as use', async () => {
    const { calls, m } = setup({ maxKeys: 2 })
    await warm(m, calls, 'A', 'a')
    await warm(m, calls, 'B', 'b')
    expect(m.status('a')).toBe('fresh')
    expect(m.size).toBe(2)
    m.delete('zzz')
    await warm(m, calls, 'C', 'c')
    expect(m.status('a')).toBeUndefined()
    expect(m.status('b')).toBe('fresh')
  })

  it('drops entries when a call settles, so a new key that fails evicts nothing', async () => {
    const { calls, m } = setup({ maxKeys: 2 })
    await warm(m, calls, 'A', 'a')
    await warm(m, calls, 'B', 'b')
    const c = settle(m('c'))
    await flush()
    // In flight: nothing is dropped yet, so size exceeds maxKeys.
    expect(m.size).toBe(3)
    calls[2]!.d.reject(new Error('x'))
    await flush()
    expect(c.error).toEqual(new Error('x'))
    expect(m.status('a')).toBe('fresh')
    expect(m.status('b')).toBe('fresh')
  })

  it('never drops an entry in flight, so size may exceed maxKeys', async () => {
    const { calls, m } = setup({ maxKeys: 2 })
    const all = ['a', 'b', 'c', 'd'].map((k) => settle(m(k)))
    await flush()
    expect(m.size).toBe(4)
    for (const c of calls) c.d.resolve('x')
    await flush()
    expect(all.every((p) => p.value === 'x')).toBe(true)
    // Settled entries never exceed maxKeys: the last two to settle are kept.
    expect(m.size).toBe(2)
    expect(m.status('c')).toBe('fresh')
    expect(m.status('d')).toBe('fresh')
  })

  it('skips entries in flight and drops the settled ones behind them', async () => {
    const { calls, m } = setup({ maxKeys: 1 })
    const a = settle(m('a'))
    await warm(m, calls, 'B', 'b')
    await warm(m, calls, 'C', 'c')
    expect(m.status('a')).toBe('pending')
    expect(m.status('b')).toBeUndefined()
    expect(m.status('c')).toBe('fresh')
    calls[0]!.d.resolve('A')
    await flush()
    expect(a.value).toBe('A')
    // Its call ended last, so it is the most recently used.
    expect(m.status('c')).toBeUndefined()
    expect(m.status('a')).toBe('fresh')
    expect(m.size).toBe(1)
  })

  it('a stale entry being refreshed is never dropped', async () => {
    const { calls, m, at } = setup({ maxKeys: 1, ttl: 10, staleWhileRevalidate: 100 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    void m('a')
    await warm(m, calls, 'B', 'b')
    expect(m.status('a')).toBe('stale')
    expect(m.size).toBe(2)
    calls[1]!.d.resolve('A2')
    await flush()
    expect(m.status('a')).toBe('fresh')
    expect(m.status('b')).toBeUndefined()
  })
})

describe('memoizeAsync: expiry without timers', () => {
  it('drops an expired entry when its key is used', async () => {
    const { calls, m, at } = setup({ ttl: 10 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    await warm(m, calls, 'A2', 'a')
    expect(calls).toHaveLength(2)
  })

  it('sweeps expired entries on a call at most once per ttl + staleWhileRevalidate', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 5 })
    await at(1)
    await warm(m, calls, 'A', 'a')
    await at(5)
    await warm(m, calls, 'B', 'b')
    const sweeps = countSweeps()
    try {
      await at(10)
      // t=16: the last sweep ran at t=1 (the first call after t=0), so no sweep before t > 16.
      void sweeps.call(() => m('b'))
      expect(sweeps.n).toBe(0)
      await at(1)
      // t=17: sweeps.
      void sweeps.call(() => m('b'))
      expect(sweeps.n).toBe(1)
      for (let i = 0; i < 15; i++) {
        // oxlint-disable-next-line no-await-in-loop -- one tick at a time
        await at(1)
        void sweeps.call(() => m('b'))
      }
      // t=18..32: no sweep.
      expect(sweeps.n).toBe(1)
      await at(1)
      void sweeps.call(() => m('c'))
      // t=33: sweeps again.
      expect(sweeps.n).toBe(2)
    } finally {
      sweeps.restore()
    }
    for (const c of calls.slice(2)) c.d.resolve('x')
    await flush()
  })

  it('without expiry it never sweeps again; with ttl + staleWhileRevalidate = 0, once per clock tick', async () => {
    const forever = setup()
    const zero = setup({ ttl: 0 })
    await forever.at(1)
    await zero.at(1)
    const sweeps = countSweeps()
    try {
      void sweeps.call(() => forever.m('a'))
      void sweeps.call(() => forever.m('b'))
      await forever.at(1e9)
      void sweeps.call(() => forever.m('c'))
      expect(sweeps.n).toBe(1)
      void sweeps.call(() => zero.m('a'))
      void sweeps.call(() => zero.m('b'))
      expect(sweeps.n).toBe(2)
      await zero.at(1)
      void sweeps.call(() => zero.m('c'))
      expect(sweeps.n).toBe(3)
    } finally {
      sweeps.restore()
    }
    for (const c of [...forever.calls, ...zero.calls]) c.d.resolve('x')
    await flush()
  })

  it('size sweeps before it counts', async () => {
    const { calls, m, at } = setup({ ttl: 10 })
    await warm(m, calls, 'A', 'a')
    await at(5)
    await warm(m, calls, 'B', 'b')
    expect(m.size).toBe(2)
    await at(5)
    expect(m.size).toBe(1)
    await at(5)
    expect(m.size).toBe(0)
  })

  it('size keeps entries in flight whose value expired', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 10 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    void m('a')
    await at(10)
    expect(m.size).toBe(1)
    expect(m.status('a')).toBe('pending')
    calls[1]!.d.resolve('B')
    await flush()
    expect(m.status('a')).toBe('fresh')
  })
})

describe('memoizeAsync: delete and clear', () => {
  it('delete forgets a value; the next call starts afresh', async () => {
    const { calls, m } = setup()
    await warm(m, calls, 'A', 'a')
    m.delete('a')
    expect(m.status('a')).toBeUndefined()
    expect(m.size).toBe(0)
    await warm(m, calls, 'B', 'a')
    expect(calls).toHaveLength(2)
  })

  it('delete of a call in flight: waiters still get the result, which is not stored', async () => {
    const { calls, m } = setup()
    const a = settle(m('a', new AbortController().signal))
    await flush()
    m.delete('a')
    expect(calls[0]!.signal.aborted).toBe(false)
    const b = settle(m('a'))
    await flush()
    expect(calls).toHaveLength(2)
    calls[0]!.d.resolve('old')
    await flush()
    expect(a.value).toBe('old')
    expect(m.status('a')).toBe('pending')
    calls[1]!.d.resolve('new')
    await flush()
    expect(b.value).toBe('new')
    expect(await m('a')).toBe('new')
  })

  it('a deleted call is cancelled when its last waiter leaves', async () => {
    const { calls, m } = setup()
    const c = new AbortController()
    const a = settle(m('a', c.signal))
    await flush()
    m.delete('a')
    void m('a')
    await flush()
    c.abort()
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect(calls[0]!.signal.aborted).toBe(true)
    // The new call for the key is untouched.
    expect(calls[1]!.signal.aborted).toBe(false)
    expect(m.status('a')).toBe('pending')
    calls[1]!.d.resolve('B')
    await flush()
  })

  it('delete aborts a background refresh nobody waits for', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 10 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    void m('a')
    await flush()
    m.delete('a')
    expect(calls[1]!.signal.aborted).toBe(true)
    expect(calls[1]!.signal.reason).toBeInstanceOf(AbortError)
    calls[1]!.d.resolve('late')
    await flush()
    expect(m.status('a')).toBeUndefined()
  })

  it('delete lets a refresh with joined waiters finish; they may still leave and cancel it', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 10 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    void m('a')
    await at(10)
    const c = new AbortController()
    const joined = settle(m('a', c.signal))
    await flush()
    m.delete('a')
    expect(calls[1]!.signal.aborted).toBe(false)
    c.abort()
    await flush()
    expect(joined.error).toBeInstanceOf(AbortError)
    expect(calls[1]!.signal.aborted).toBe(true)
  })

  it('clear forgets every key', async () => {
    const { calls, m, at } = setup({ ttl: 10, staleWhileRevalidate: 10 })
    await warm(m, calls, 'A', 'a')
    await at(10)
    void m('a')
    const b = settle(m('b'))
    await flush()
    m.clear()
    expect(m.size).toBe(0)
    expect(calls[1]!.signal.aborted).toBe(true)
    expect(calls[2]!.signal.aborted).toBe(false)
    calls[2]!.d.resolve('B')
    await flush()
    expect(b.value).toBe('B')
    expect(m.size).toBe(0)
    m.clear()
  })
})

const one = async () => 1

describe('memoizeAsync: validation and exports', () => {
  it('validates options at creation', () => {
    for (const [opts, what] of [
      [{ ttl: -1 }, 'ttl'],
      [{ ttl: NaN }, 'ttl'],
      [{ staleWhileRevalidate: -1 }, 'staleWhileRevalidate'],
      [{ staleWhileRevalidate: NaN }, 'staleWhileRevalidate'],
      [{ maxKeys: 0 }, 'maxKeys'],
      [{ maxKeys: 1.5 }, 'maxKeys'],
      [{ maxKeys: NaN }, 'maxKeys'],
      [{ maxKeys: -Infinity }, 'maxKeys'],
    ] as const) {
      expect(() => memoizeAsync(one, opts)).toThrow(new RangeError(`Invalid ${what}`))
    }
    expect(() => memoizeAsync(one, { ttl: 0, staleWhileRevalidate: 0, maxKeys: 1 })).not.toThrow()
  })

  it('works with the default clock', async () => {
    let n = 0
    const m = memoizeAsync(async (x: number) => x + n++)
    expect(await m(1)).toBe(1)
    expect(await m(1)).toBe(1)
    expect(m.size).toBe(1)
  })

  it('is exported from promisepilot/cache with AbortError, not from the root', () => {
    expect(cacheEntry.memoizeAsync).toBe(memoizeAsync)
    expect(cacheEntry.AbortError).toBe(AbortError)
    expect('memoizeAsync' in root).toBe(false)
  })
})

describe('memoizeAsync: types', () => {
  it('has three overloads and an optional trailing signal', () => {
    const none = memoizeAsync(async () => 1)
    expectTypeOf(none).toEqualTypeOf<MemoizedFn<[], number>>()
    expectTypeOf(none).parameters.toEqualTypeOf<[signal?: AbortSignal]>()

    const withSignal = memoizeAsync(async (id: string, n: number, _signal: AbortSignal) => id + n)
    expectTypeOf(withSignal).toEqualTypeOf<MemoizedFn<[string, number], string>>()
    expectTypeOf(withSignal).parameters.toEqualTypeOf<[string, number, signal?: AbortSignal]>()
    expectTypeOf(withSignal('a', 1)).toEqualTypeOf<Promise<string>>()
    expectTypeOf(withSignal('a', 1, new AbortController().signal)).toEqualTypeOf<Promise<string>>()

    const fixed = memoizeAsync(async (id: string) => ({ id }))
    expectTypeOf(fixed).toEqualTypeOf<MemoizedFn<[string], { id: string }>>()

    // Optional and rest parameters would get the signal: they must declare it.
    // @ts-expect-error: optional parameter without a signal parameter
    memoizeAsync(async (_id?: string) => 1)
    // @ts-expect-error: wrong argument type
    void fixed(1).catch(() => {})
  })

  it('delete and status take fn’s arguments; size is a readonly number', () => {
    const m = memoizeAsync(async (id: string, _n: number) => id)
    expectTypeOf(m.delete).parameters.toEqualTypeOf<[string, number]>()
    expectTypeOf(m.status).parameters.toEqualTypeOf<[string, number]>()
    expectTypeOf(m.status('a', 1)).toEqualTypeOf<CacheStatus | undefined>()
    expectTypeOf(m.size).toEqualTypeOf<number>()
    expectTypeOf<CacheStatus>().toEqualTypeOf<'fresh' | 'stale' | 'pending'>()
    expectTypeOf<Readonly<Pick<typeof m, 'size'>>>().toEqualTypeOf<Pick<typeof m, 'size'>>()
    // @ts-expect-error: status takes fn's arguments
    m.status(1)
  })

  it('types key from fn’s arguments', () => {
    memoizeAsync(async (id: string, n: number) => id + n, {
      key: (id, n) => {
        expectTypeOf(id).toEqualTypeOf<string>()
        expectTypeOf(n).toEqualTypeOf<number>()
        return id
      },
    })
    expectTypeOf<MemoizeOptions<[string]>['key']>().toEqualTypeOf<
      ((...args: [string]) => unknown) | undefined
    >()
  })

  it('a MemoizedFn is a valid input of latest and debounceAsync', () => {
    const search = memoizeAsync(async (q: string, _signal: AbortSignal) => [q])
    const last = latest(search)
    expectTypeOf(last).parameters.toEqualTypeOf<[string]>()
    expectTypeOf(last('a')).toEqualTypeOf<Promise<string[]>>()
    const debounced = debounceAsync(search, 300)
    expectTypeOf(debounced).parameters.toEqualTypeOf<[string]>()
    expectTypeOf(debounced('a')).toEqualTypeOf<Promise<string[]>>()
  })
})
