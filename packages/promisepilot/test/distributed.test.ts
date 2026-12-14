import * as fc from 'fast-check'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { AbortError } from '../src/core/errors'
import {
  createDistributedLimiter,
  memoryRateStore,
  type DistributedLimiter,
  type RateRule,
  type RateStore,
  type Runner,
} from '../src/distributed/index'
import * as root from '../src/index'
import { createTestClock, flush, settle, type TestClock } from './helpers/clock'
import { deferred, type Deferred } from './helpers/deferred'
import { rateStoreContract } from './helpers/rate-store-contract'

interface Take {
  key: string
  rule: RateRule
  d: Deferred<number>
}

/** A store whose every `take` the test answers by hand. */
function manualStore(): RateStore & { takes: Take[] } {
  const takes: Take[] = []
  return {
    takes,
    take(key, rule) {
      const d = deferred<number>()
      takes.push({ key, rule, d })
      return d.promise
    },
  }
}

/** A task that records the clock time it started at and resolves `value`. */
const at =
  (clock: TestClock, log: number[], value = 0) =>
  async () => {
    log.push(clock.now())
    return value
  }

rateStoreContract(
  'memoryRateStore',
  () => {
    const clock = createTestClock(1000)
    return { store: memoryRateStore({ clock }), sleep: (ms) => clock.advance(ms) }
  },
  { exact: true },
)

describe('createDistributedLimiter: options', () => {
  const store = memoryRateStore()
  it.each([0, -1, 1.5, NaN, Infinity])('rejects limit %s', (limit) => {
    expect(() => createDistributedLimiter({ store, limit, interval: 1 })).toThrow(
      new RangeError('Invalid limit'),
    )
  })
  it.each([0, -1, NaN, Infinity])('rejects interval %s', (interval) => {
    expect(() => createDistributedLimiter({ store, limit: 1, interval })).toThrow(
      new RangeError('Invalid interval'),
    )
  })
  it('accepts a fractional interval', () => {
    expect(() => createDistributedLimiter({ store, limit: 1, interval: 0.5 })).not.toThrow()
  })
})

describe('createDistributedLimiter: taking starts', () => {
  it('asks the store with prefix + key and the rule, then runs the task', async () => {
    const store = manualStore()
    const limiter = createDistributedLimiter({ store, limit: 3, interval: 1000 })
    const fn = vi.fn<(signal: AbortSignal) => Promise<string>>(async (signal: AbortSignal) => {
      expect(signal).toBeInstanceOf(AbortSignal)
      return 'ok'
    })
    const run = settle(limiter.run('user:1', fn))
    expect(store.takes.map(({ key, rule }) => [key, rule])).toEqual([
      ['promisepilot:user:1', { limit: 3, interval: 1000 }],
    ])
    expect(fn).not.toHaveBeenCalled()
    store.takes[0]!.d.resolve(0)
    await flush()
    expect(run.value).toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('uses a custom prefix, including an empty one', async () => {
    const store = manualStore()
    void createDistributedLimiter({ store, limit: 1, interval: 1, prefix: 'api{x}:' }).run(
      'k',
      async () => 1,
    )
    void createDistributedLimiter({ store, limit: 1, interval: 1, prefix: '' }).run(
      'k',
      async () => 1,
    )
    expect(store.takes.map((t) => t.key)).toEqual(['api{x}:k', 'k'])
  })

  it('passes the caller signal to the task', async () => {
    const store = memoryRateStore()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 1000 })
    const c = new AbortController()
    expect(await limiter.run('k', async (s) => s, { signal: c.signal })).toBe(c.signal)
  })

  it('settles with the task result or error, also for a synchronous throw', async () => {
    const limiter = createDistributedLimiter({
      store: memoryRateStore(),
      limit: 10,
      interval: 1000,
    })
    const boom = new Error('boom')
    await expect(limiter.run('k', () => Promise.reject(boom))).rejects.toBe(boom)
    await expect(
      limiter.run('k', () => {
        throw boom
      }),
    ).rejects.toBe(boom)
    await expect(limiter.run('k', async () => 5)).resolves.toBe(5)
  })

  it('serves waiters in FIFO order, one take in flight per key', async () => {
    const store = manualStore()
    const clock = createTestClock()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 100, clock })
    const order: number[] = []
    const runs = [1, 2, 3].map((i) =>
      limiter.run('k', async () => {
        order.push(i)
        return i
      }),
    )
    expect(store.takes).toHaveLength(1)
    store.takes[0]!.d.resolve(0)
    await flush()
    expect(order).toEqual([1])
    expect(store.takes).toHaveLength(2)
    store.takes[1]!.d.resolve(0)
    await flush()
    store.takes[2]!.d.resolve(0)
    expect(await Promise.all(runs)).toEqual([1, 2, 3])
    expect(order).toEqual([1, 2, 3])
    expect(store.takes).toHaveLength(3)
  })

  it('waits one timer for the returned ms, then asks again', async () => {
    const store = manualStore()
    const clock = createTestClock()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 100, clock })
    const log: number[] = []
    void limiter.run('k', at(clock, log))
    void limiter.run('k', at(clock, log))
    store.takes[0]!.d.resolve(70)
    await flush()
    expect(clock.timers).toBe(1)
    await clock.advance(69)
    expect(store.takes).toHaveLength(1)
    await clock.advance(1)
    expect(store.takes).toHaveLength(2)
    expect(clock.timers).toBe(0)
    store.takes[1]!.d.resolve(0)
    await flush()
    expect(log).toEqual([70])
    store.takes[2]!.d.resolve(0)
    await flush()
    expect(log).toEqual([70, 70])
    expect(clock.timers).toBe(0)
  })

  it('keeps keys independent', async () => {
    const clock = createTestClock()
    const limiter = createDistributedLimiter({
      store: memoryRateStore({ clock }),
      limit: 1,
      interval: 100,
      clock,
    })
    const log: number[] = []
    void limiter.run('a', at(clock, log))
    void limiter.run('a', at(clock, log))
    void limiter.run('b', at(clock, log))
    await flush()
    expect(log).toEqual([0, 0])
    await clock.advance(100)
    expect(log).toEqual([0, 0, 100])
    expect(clock.timers).toBe(0)
  })

  it('limits the rate across limiters sharing one store (sliding window)', async () => {
    const clock = createTestClock()
    const store = memoryRateStore({ clock })
    const opts = { store, limit: 2, interval: 100, clock }
    const [p1, p2] = [createDistributedLimiter(opts), createDistributedLimiter(opts)]
    const log: number[] = []
    for (let i = 0; i < 3; i++) {
      void p1.run('g', at(clock, log))
      void p2.run('g', at(clock, log))
    }
    await clock.advance(1000)
    expect(log).toEqual([0, 0, 100, 100, 200, 200])
    expect(clock.timers).toBe(0)
  })

  it('get(key) returns a Runner bound to the key', async () => {
    const store = manualStore()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 1 })
    const runner = limiter.get('k')
    const c = new AbortController()
    const run = settle(runner.run(async (s) => s, { signal: c.signal }))
    expect(store.takes[0]!.key).toBe('promisepilot:k')
    store.takes[0]!.d.resolve(0)
    await flush()
    expect(run.value).toBe(c.signal)
    store.takes.length = 0
    void runner.run(async () => 1)
    expect(store.takes[0]!.key).toBe('promisepilot:k')
  })
})

describe('createDistributedLimiter: abort', () => {
  it('rejects an already aborted signal without touching the store', async () => {
    const store = manualStore()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 1 })
    const reason = new Error('why')
    const fn = vi.fn<() => Promise<number>>(async () => 1)
    const error = await limiter
      .run('k', fn, { signal: AbortSignal.abort(reason) })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AbortError)
    expect((error as AbortError).cause).toBe(reason)
    expect(store.takes).toHaveLength(0)
    expect(fn).not.toHaveBeenCalled()
  })

  it('rejects a waiting caller at once and removes it from the queue', async () => {
    const store = manualStore()
    const clock = createTestClock()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 100, clock })
    const log: number[] = []
    const c = new AbortController()
    void limiter.run('k', at(clock, log, 1))
    const second = settle(limiter.run('k', at(clock, log, 2), { signal: c.signal }))
    const third = settle(limiter.run('k', at(clock, log, 3)))
    c.abort()
    await flush()
    expect(second.error).toBeInstanceOf(AbortError)
    store.takes[0]!.d.resolve(0)
    await flush()
    store.takes[1]!.d.resolve(0)
    await flush()
    expect(third.value).toBe(3)
    expect(log).toHaveLength(2)
    expect(store.takes).toHaveLength(2)
  })

  it('hands a start recorded for an aborted head to the next waiter', async () => {
    const store = manualStore()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 100 })
    const c = new AbortController()
    const fn = vi.fn<() => Promise<number>>(async () => 1)
    const head = settle(limiter.run('k', fn, { signal: c.signal }))
    const next = settle(limiter.run('k', async () => 2))
    c.abort()
    await flush()
    expect(head.error).toBeInstanceOf(AbortError)
    store.takes[0]!.d.resolve(0)
    await flush()
    expect(next.value).toBe(2)
    expect(fn).not.toHaveBeenCalled()
    expect(store.takes).toHaveLength(1)
  })

  it('loses a start recorded for an aborted head with no successor; the key is dropped', async () => {
    const store = manualStore()
    const clock = createTestClock()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 100, clock })
    const c = new AbortController()
    const head = settle(limiter.run('k', async () => 1, { signal: c.signal }))
    c.abort()
    await flush()
    expect(head.error).toBeInstanceOf(AbortError)
    // A caller joining while the take is in flight waits for it rather than asking again.
    const late = settle(limiter.run('k', async () => 2))
    expect(store.takes).toHaveLength(1)
    store.takes[0]!.d.resolve(0)
    await flush()
    expect(late.value).toBe(2)
    // Nobody waits now: the answer is lost and a new caller asks afresh.
    const c2 = new AbortController()
    void limiter.run('k', async () => 3, { signal: c2.signal }).catch(() => {})
    c2.abort()
    store.takes[1]!.d.resolve(0)
    await flush()
    void limiter.run('k', async () => 4)
    expect(store.takes).toHaveLength(3)
    expect(clock.timers).toBe(0)
  })

  it('a head aborted during a wait answer: the next waiter gets the timer', async () => {
    const store = manualStore()
    const clock = createTestClock()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 100, clock })
    const c = new AbortController()
    void limiter.run('k', async () => 1, { signal: c.signal }).catch(() => {})
    const next = settle(limiter.run('k', async () => 2))
    c.abort()
    store.takes[0]!.d.resolve(40)
    await flush()
    expect(clock.timers).toBe(1)
    await clock.advance(40)
    store.takes[1]!.d.resolve(0)
    await flush()
    expect(next.value).toBe(2)
  })

  it('clears the timer and drops the key when the last waiter aborts', async () => {
    const store = manualStore()
    const clock = createTestClock()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 100, clock })
    const c = new AbortController()
    const run = settle(limiter.run('k', async () => 1, { signal: c.signal }))
    store.takes[0]!.d.resolve(50)
    await flush()
    expect(clock.timers).toBe(1)
    c.abort()
    await flush()
    expect(run.error).toBeInstanceOf(AbortError)
    expect(clock.timers).toBe(0)
    await clock.advance(100)
    expect(store.takes).toHaveLength(1)
    // The key was dropped: a new caller asks at once.
    void limiter.run('k', async () => 2)
    expect(store.takes).toHaveLength(2)
  })

  it('keeps the timer while other callers still wait', async () => {
    const store = manualStore()
    const clock = createTestClock()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 100, clock })
    const c = new AbortController()
    void limiter.run('k', async () => 1)
    void limiter.run('k', async () => 2, { signal: c.signal }).catch(() => {})
    store.takes[0]!.d.resolve(0)
    await flush()
    store.takes[1]!.d.resolve(50)
    await flush()
    const third = settle(limiter.run('k', async () => 3))
    c.abort()
    await flush()
    expect(clock.timers).toBe(1)
    await clock.advance(50)
    store.takes[2]!.d.resolve(0)
    await flush()
    expect(third.value).toBe(3)
  })

  it('does not abort a started task: it settles with the task result', async () => {
    const limiter = createDistributedLimiter({ store: memoryRateStore(), limit: 1, interval: 1 })
    const c = new AbortController()
    const gate = deferred<string>()
    const run = settle(
      limiter.run(
        'k',
        (s) => {
          expect(s).toBe(c.signal)
          return gate.promise
        },
        { signal: c.signal },
      ),
    )
    await flush()
    c.abort()
    await flush()
    expect(run.state).toBe('pending')
    gate.resolve('done')
    await flush()
    expect(run.value).toBe('done')
  })

  it('adds one abort listener per waiter and removes it when the waiter leaves', async () => {
    const store = manualStore()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 1 })
    const c = new AbortController()
    const add = vi.spyOn(c.signal, 'addEventListener')
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    const runs = [1, 2, 3].map((i) => settle(limiter.run('k', async () => i, { signal: c.signal })))
    expect(add).toHaveBeenCalledTimes(3)
    store.takes[0]!.d.resolve(0) // started
    await flush()
    store.takes[1]!.d.reject(new Error('down')) // failed
    await flush()
    c.abort() // aborted
    await flush()
    expect(runs.map((r) => r.state)).toEqual(['fulfilled', 'rejected', 'rejected'])
    expect(remove).toHaveBeenCalledTimes(3)
  })
})

describe('createDistributedLimiter: store failures', () => {
  it('rejects the head with the store error; the next waiter asks again', async () => {
    const store = manualStore()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 1 })
    const fn = vi.fn<() => Promise<number>>(async () => 1)
    const head = settle(limiter.run('k', fn))
    const next = settle(limiter.run('k', async () => 2))
    const down = new Error('down')
    store.takes[0]!.d.reject(down)
    await flush()
    expect(head.error).toBe(down)
    expect(fn).not.toHaveBeenCalled()
    expect(store.takes).toHaveLength(2)
    store.takes[1]!.d.resolve(0)
    await flush()
    expect(next.value).toBe(2)
  })

  it('catches a store that throws synchronously', async () => {
    const down = new Error('down')
    const store: RateStore = {
      take: () => {
        throw down
      },
    }
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 1 })
    await expect(limiter.run('k', async () => 1)).rejects.toBe(down)
  })

  it('runs the head with failOpen, then the next waiter asks again', async () => {
    const store = manualStore()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 1, failOpen: true })
    const head = settle(limiter.run('k', async () => 1))
    const next = settle(limiter.run('k', async () => 2))
    store.takes[0]!.d.reject(new Error('down'))
    await flush()
    expect(head.value).toBe(1)
    expect(next.state).toBe('pending')
    store.takes[1]!.d.reject(new Error('down'))
    await flush()
    expect(next.value).toBe(2)
  })

  it('does not pass a failure for an aborted head on to the next waiter', async () => {
    const store = manualStore()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 1 })
    const c = new AbortController()
    const head = settle(limiter.run('k', async () => 1, { signal: c.signal }))
    const next = settle(limiter.run('k', async () => 2))
    c.abort()
    store.takes[0]!.d.reject(new Error('down'))
    await flush()
    expect(head.error).toBeInstanceOf(AbortError)
    expect(next.state).toBe('pending')
    expect(store.takes).toHaveLength(2)
    store.takes[1]!.d.resolve(0)
    await flush()
    expect(next.value).toBe(2)
  })

  it('drops the key after a failure with nobody waiting', async () => {
    const store = manualStore()
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 1 })
    const head = settle(limiter.run('k', async () => 1))
    store.takes[0]!.d.reject(new Error('down'))
    await flush()
    expect(head.state).toBe('rejected')
    void limiter.run('k', async () => 2)
    expect(store.takes).toHaveLength(2)
  })
})

describe('memoryRateStore', () => {
  it('uses the real clock by default', async () => {
    const store = memoryRateStore()
    expect(await store.take('k', { limit: 1, interval: 60_000 })).toBe(0)
    const wait = await store.take('k', { limit: 1, interval: 60_000 })
    expect(wait).toBeGreaterThan(59_000)
    expect(wait).toBeLessThanOrEqual(60_000)
  })

  it('honours a smaller limit for a key that already holds more starts', async () => {
    const clock = createTestClock()
    const store = memoryRateStore({ clock })
    for (let i = 0; i < 3; i++) {
      // oxlint-disable-next-line no-await-in-loop -- starts are spaced in time
      expect(await store.take('k', { limit: 3, interval: 100 })).toBe(0)
      // oxlint-disable-next-line no-await-in-loop -- starts are spaced in time
      await clock.advance(10)
    }
    // Starts at 0, 10, 20; now 30. With limit 1 the newest must expire: at 120.
    expect(await store.take('k', { limit: 1, interval: 100 })).toBe(90)
    // With limit 2 the second newest: at 110.
    expect(await store.take('k', { limit: 2, interval: 100 })).toBe(80)
  })

  it('drops keys with no recent starts', async () => {
    const clock = createTestClock()
    const store = memoryRateStore({ clock })
    const rule = { limit: 1, interval: 100 }
    await store.take('a', rule)
    await clock.advance(50)
    await store.take('b', rule)
    await clock.advance(50)
    // `a` expired at 100: the next take drops it and records `a` afresh.
    expect(await store.take('a', rule)).toBe(0)
    expect(await store.take('b', rule)).toBe(50)
  })
})

describe('createDistributedLimiter: entry point', () => {
  it('is not re-exported from the root', () => {
    expect(root).not.toHaveProperty('createDistributedLimiter')
    expect(root).not.toHaveProperty('memoryRateStore')
  })
})

describe('createDistributedLimiter: types', () => {
  it('infers results and returns a Runner from get', () => {
    const limiter = createDistributedLimiter({ store: memoryRateStore(), limit: 1, interval: 1 })
    expectTypeOf(limiter).toEqualTypeOf<DistributedLimiter>()
    expectTypeOf(limiter.run('k', async () => 1)).toEqualTypeOf<Promise<number>>()
    expectTypeOf(limiter.run('k', async () => 'a' as const)).toEqualTypeOf<Promise<'a'>>()
    expectTypeOf(limiter.run).parameter(1).parameter(0).toEqualTypeOf<AbortSignal>()
    expectTypeOf(limiter.run).parameter(0).toEqualTypeOf<string>()
    expectTypeOf(limiter.get('k')).toEqualTypeOf<Runner>()
    expectTypeOf(limiter.get('k').run(async () => 1)).toEqualTypeOf<Promise<number>>()
    expectTypeOf(memoryRateStore()).toEqualTypeOf<RateStore>()
    expectTypeOf<RateStore['take']>().returns.toEqualTypeOf<Promise<number>>()
    // @ts-expect-error: keys are strings
    void limiter.run(1, async () => 1).catch(() => {})
    // @ts-expect-error: store is required
    void createDistributedLimiter({ limit: 1, interval: 1 })
  })
})

interface NodeLikeProcess {
  on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
}

describe('createDistributedLimiter: reliability', () => {
  it('leaves no abort listeners on a long-lived signal after 3 000 tasks over many keys', async () => {
    const add = EventTarget.prototype.addEventListener
    const remove = EventTarget.prototype.removeEventListener
    const { signal } = new AbortController()
    let balance = 0
    signal.addEventListener = function (this: AbortSignal, ...args: Parameters<typeof add>) {
      balance += 1
      return add.apply(this, args)
    }
    signal.removeEventListener = function (this: AbortSignal, ...args: Parameters<typeof add>) {
      balance -= 1
      return remove.apply(this, args)
    }
    let n = 0
    const store: RateStore = {
      take: async () => {
        if (++n % 11 === 0) throw new Error('down')
        return 0
      },
    }
    const limiter = createDistributedLimiter({ store, limit: 1, interval: 1 })
    const runs: Promise<unknown>[] = []
    for (let i = 0; i < 3000; i++) {
      runs.push(
        limiter.run(
          `k${i % 100}`,
          async () => {
            if (i % 7 === 0) throw new Error('x')
            return i
          },
          { signal },
        ),
      )
    }
    await Promise.allSettled(runs)
    expect(balance).toBe(0)
  })

  it('produces no unhandled rejections on any path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (globalThis as unknown as { process: NodeLikeProcess }).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      const memory = memoryRateStore({ clock })
      let fail = false
      const store: RateStore = {
        take: (key, rule) => (fail ? Promise.reject(new Error('down')) : memory.take(key, rule)),
      }
      const limiter = createDistributedLimiter({ store, limit: 1, interval: 10, clock })
      const ctrls = Array.from({ length: 3 }, () => new AbortController())
      const runs = [
        limiter.run('a', async () => 1, { signal: ctrls[0]!.signal }), // aborted in flight
        limiter.run('a', async () => 2), // gets the aborted head's start
        limiter.run('a', async () => 3, { signal: ctrls[1]!.signal }), // aborted on a timer
        limiter.run('a', async () => 4, { signal: AbortSignal.abort() }), // aborted before
        limiter.run('a', () => Promise.reject(new Error('task'))), // task fails
        limiter.run('b', async () => 5), // starts at once
        limiter.run('b', async () => 6, { signal: ctrls[2]!.signal }), // last waiter aborted
      ].map((p) => p.then(String, (e: Error) => e.name + ':' + e.message))
      ctrls[0]!.abort()
      await clock.advance(1)
      ctrls[1]!.abort()
      ctrls[2]!.abort()
      fail = true
      const failed = limiter.run('c', async () => 7).catch((e: Error) => e.message)
      fail = false
      await clock.advance(100)
      expect(await Promise.all([...runs, failed])).toEqual([
        'AbortError:Aborted',
        '2',
        'AbortError:Aborted',
        'AbortError:Aborted',
        'Error:task',
        '5',
        'AbortError:Aborted',
        'down',
      ])
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
      expect(clock.timers).toBe(0)
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})

interface Arrival {
  at: number
  proc: number
  key: number
  duration: number
  abortAt: number | undefined
}

describe('createDistributedLimiter: properties', () => {
  it('N processes on one store: at most `limit` starts per window, every task settles once', async () => {
    const arrival = fc.record({
      at: fc.integer({ min: 0, max: 200 }),
      proc: fc.integer({ min: 0, max: 3 }),
      key: fc.integer({ min: 0, max: 2 }),
      duration: fc.integer({ min: 0, max: 50 }),
      abortAt: fc.option(fc.integer({ min: 0, max: 300 }), { nil: undefined }),
    })
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 1, max: 60 }),
        fc.array(arrival, { maxLength: 40 }),
        async (limit, interval, arrivals: Arrival[]) => {
          const clock = createTestClock()
          const store = memoryRateStore({ clock })
          const procs = Array.from({ length: 4 }, () =>
            createDistributedLimiter({ store, limit, interval, clock }),
          )
          const starts = new Map<number, number[]>()
          const settled = arrivals.map(() => 0)
          for (const [i, a] of arrivals.entries()) {
            const c = new AbortController()
            if (a.abortAt !== undefined) clock.setTimeout(() => c.abort(), a.abortAt)
            clock.setTimeout(() => {
              procs[a.proc]!.run(
                `k${a.key}`,
                () => {
                  const list = starts.get(a.key) ?? []
                  starts.set(a.key, [...list, clock.now()])
                  return new Promise<void>((resolve) => clock.setTimeout(resolve, a.duration))
                },
                { signal: c.signal },
              ).then(
                () => settled[i]!++,
                () => settled[i]!++,
              )
            }, a.at)
          }
          await clock.runAll()
          await flush()
          for (const list of starts.values()) {
            // Starts are recorded in order; any `limit + 1` consecutive ones span ≥ interval.
            for (let j = limit; j < list.length; j++) {
              expect(list[j]! - list[j - limit]!).toBeGreaterThanOrEqual(interval)
            }
          }
          expect(settled.every((n) => n === 1)).toBe(true)
          expect(clock.timers).toBe(0)
        },
      ),
      { numRuns: 300 },
    )
  })
})
