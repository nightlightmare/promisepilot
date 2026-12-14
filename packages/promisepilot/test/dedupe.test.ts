import { describe, expect, expectTypeOf, it } from 'vitest'
import { dedupe } from '../src/timing/dedupe'
import { createTestClock, flush, settle } from './helpers/clock'
import { deferred, type Deferred } from './helpers/deferred'

function counted<T>() {
  const calls: { args: unknown[]; d: Deferred<T> }[] = []
  const fn = (...args: unknown[]): Promise<T> => {
    const d = deferred<T>()
    calls.push({ args, d })
    return d.promise
  }
  return { fn, calls }
}

describe('dedupe', () => {
  it('joins concurrent calls with the same arguments into one call', async () => {
    const { fn, calls } = counted<string>()
    const get = dedupe(fn as (id: string, n: number) => Promise<string>)
    const a = settle(get('a', 1))
    const b = settle(get('a', 1))
    const c = settle(get('b', 1))
    await flush()
    expect(calls.map((x) => x.args)).toEqual([
      ['a', 1],
      ['b', 1],
    ])
    calls[0]!.d.resolve('A')
    calls[1]!.d.resolve('B')
    await flush()
    expect([a.value, b.value, c.value]).toEqual(['A', 'A', 'B'])
  })

  it('without ttl, calls again once the previous call settled', async () => {
    const { fn, calls } = counted<number>()
    const get = dedupe(fn)
    const first = get(1)
    calls[0]!.d.resolve(1)
    expect(await first).toBe(1)
    void get(1)
    await flush()
    expect(calls).toHaveLength(2)
  })

  it('does not cache errors: every waiting caller gets the error, the next call tries again', async () => {
    const { fn, calls } = counted<number>()
    const get = dedupe(fn)
    const boom = new Error('boom')
    const a = settle(get(1))
    const b = settle(get(1))
    await flush()
    calls[0]!.d.reject(boom)
    await flush()
    expect(a.error).toBe(boom)
    expect(b.error).toBe(boom)
    const c = settle(get(1))
    await flush()
    expect(calls).toHaveLength(2)
    calls[1]!.d.resolve(2)
    await flush()
    expect(c.value).toBe(2)
    const sync = dedupe((): Promise<never> => {
      throw boom
    })
    await expect(sync()).rejects.toBe(boom)
  })

  it('ttl keeps a successful result for `ttl` ms', async () => {
    const clock = createTestClock()
    const { fn, calls } = counted<number>()
    const get = dedupe(fn, { ttl: 100, clock })
    const first = get(1)
    await flush()
    calls[0]!.d.resolve(1)
    await first
    await clock.advance(99)
    expect(await get(1)).toBe(1)
    expect(calls).toHaveLength(1)
    await clock.advance(1)
    expect(clock.timers).toBe(0)
    void get(1)
    await flush()
    expect(calls).toHaveLength(2)
  })

  it('ttl does not keep errors', async () => {
    const clock = createTestClock()
    const { fn, calls } = counted<number>()
    const get = dedupe(fn, { ttl: 100, clock })
    const a = settle(get(1))
    await flush()
    calls[0]!.d.reject(new Error('x'))
    await flush()
    expect(a.state).toBe('rejected')
    void get(1)
    await flush()
    expect(calls).toHaveLength(2)
    expect(clock.timers).toBe(0)
  })

  it('ttl: Infinity keeps results without a timer', async () => {
    const clock = createTestClock()
    let n = 0
    const get = dedupe(async () => ++n, { ttl: Infinity, clock })
    expect(await get()).toBe(1)
    await clock.advance(1e9)
    expect(await get()).toBe(1)
    expect(clock.timers).toBe(0)
  })

  it('uses a custom key', async () => {
    const { fn, calls } = counted<number>()
    const get = dedupe(fn as (user: { id: number; name: string }) => Promise<number>, {
      key: (user) => String(user.id),
    })
    void get({ id: 1, name: 'a' })
    void get({ id: 1, name: 'b' })
    await flush()
    expect(calls).toHaveLength(1)
  })

  it('the default key compares arguments by JSON value', async () => {
    const { fn, calls } = counted<number>()
    const get = dedupe(fn as (q: { page: number }) => Promise<number>)
    void get({ page: 1 })
    void get({ page: 1 })
    void get({ page: 2 })
    await flush()
    expect(calls).toHaveLength(2)
  })

  it('rejects instead of throwing when the key cannot be computed', async () => {
    const get = dedupe(async (n: bigint) => n)
    await expect(get(1n)).rejects.toBeInstanceOf(TypeError)
  })

  it('throws RangeError for an invalid ttl', () => {
    for (const bad of [-1, Number.NaN]) {
      expect(() => dedupe(async () => 1, { ttl: bad })).toThrow(RangeError)
    }
  })

  it('keeps the signature', () => {
    const get = dedupe(async (id: string, full: boolean) => ({ id, full }))
    expectTypeOf(get).parameters.toEqualTypeOf<[id: string, full: boolean]>()
    expectTypeOf(get).returns.toEqualTypeOf<Promise<{ id: string; full: boolean }>>()
    dedupe(async (a: number, b: string) => a + b, {
      key: (a, b) => {
        expectTypeOf(a).toBeNumber()
        expectTypeOf(b).toBeString()
        return `${a}:${b}`
      },
    })
  })
})
