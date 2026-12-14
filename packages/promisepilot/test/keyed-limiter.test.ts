import * as fc from 'fast-check'
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { AbortError, QueueClearedError } from '../src/core/errors'
import {
  createKeyedLimiter,
  createLimiter,
  tokenBucket,
  type KeyedLimiter,
  type KeyedLimiterOptions,
  type Limiter,
  type LimiterOptions,
} from '../src/limiter'
import * as root from '../src/index'
import { createTestClock, flush, settle, type TestClock } from './helpers/clock'
import { deferred } from './helpers/deferred'

/** A task that takes `ms` on the manual clock and records when it starts. */
const task =
  <T>(clock: TestClock, ms: number, value: T, at?: number[]) =>
  () => {
    at?.push(clock.now())
    return new Promise<T>((resolve) => clock.setTimeout(() => resolve(value), ms))
  }

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createKeyedLimiter: a limiter per key', () => {
  it('limits each key on its own: one key does not wait for another', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ concurrency: 1, clock })
    const at: Record<string, number[]> = { a: [], b: [] }
    const runs = ['a', 'a', 'b', 'b'].map((k) => settle(keyed.run(k, task(clock, 10, k, at[k]))))
    expect(at).toEqual({ a: [0], b: [0] })
    expect(keyed.size).toBe(2)
    await clock.advance(20)
    expect(at).toEqual({ a: [0, 10], b: [0, 10] })
    expect(runs.map((r) => r.value)).toEqual(['a', 'a', 'b', 'b'])
  })

  it('gives every key its own rate state from one token-bucket spec', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ rate: tokenBucket({ capacity: 1, refillPerSec: 1 }), clock })
    const at: Record<string, number[]> = { a: [], b: [] }
    await clock.advance(500)
    for (const k of ['a', 'b', 'a', 'b'])
      void keyed.run(k, async () => void at[k]!.push(clock.now()))
    expect(at).toEqual({ a: [500], b: [500] })
    await clock.advance(1000)
    expect(at).toEqual({ a: [500, 1500], b: [500, 1500] })
  })

  it('gives every key its own sliding window', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ rate: { limit: 2, interval: 100 }, clock })
    const at: Record<string, number[]> = { a: [], b: [] }
    for (const k of ['a', 'a', 'a', 'b', 'b']) {
      void keyed.run(k, async () => void at[k]!.push(clock.now()))
    }
    await clock.advance(100)
    expect(at).toEqual({ a: [0, 0, 100], b: [0, 0] })
  })

  it('passes priority and signal to the key limiter', async () => {
    const keyed = createKeyedLimiter({ concurrency: 1 })
    const gate = deferred()
    const order: string[] = []
    const c = new AbortController()
    void keyed.run('k', () => gate.promise)
    const seen = settle(keyed.run('k', async (signal) => signal, { signal: c.signal }))
    void keyed.run('k', async () => void order.push('low'), { priority: -1 })
    void keyed.run('k', async () => void order.push('high'), { priority: 1 })
    expect(keyed.get('k').size).toBe(3)
    gate.resolve()
    await flush()
    expect(order).toEqual(['high', 'low'])
    expect(seen.value).toBe(c.signal)
  })

  it('settles with the task result or error', async () => {
    const keyed = createKeyedLimiter()
    await expect(keyed.run('k', async () => 42)).resolves.toBe(42)
    const error = new Error('boom')
    await expect(keyed.run('k', () => Promise.reject(error))).rejects.toBe(error)
    await expect(
      keyed.run('k', () => {
        throw error
      }),
    ).rejects.toBe(error)
  })

  it('get() creates the key limiter on demand and returns the same one while the key lives', async () => {
    const keyed = createKeyedLimiter({ concurrency: 2 })
    expect(keyed.size).toBe(0)
    const a = keyed.get('a')
    expect(keyed.size).toBe(1)
    expect(keyed.get('a')).toBe(a)
    expect(keyed.get('b')).not.toBe(a)
    expect(keyed.size).toBe(2)
    a.pause()
    const r = settle(keyed.run('a', async () => 'a'))
    await flush()
    expect(r.state).toBe('pending')
    expect(a.size).toBe(1)
    a.resume()
    await flush()
    expect(r.value).toBe('a')
  })

  it('compares keys with SameValueZero, so any value can be a key', async () => {
    const keyed = createKeyedLimiter<unknown>()
    const obj = {}
    keyed.get(obj)
    keyed.get({})
    keyed.get(Number.NaN)
    keyed.get(Number.NaN)
    keyed.get(0)
    keyed.get(-0)
    expect(keyed.size).toBe(4)
  })

  it('validates the options at creation', () => {
    for (const maxKeys of [0, -1, 1.5, Number.NaN]) {
      expect(() => createKeyedLimiter({ maxKeys })).toThrow(new RangeError('Invalid maxKeys'))
    }
    for (const idleTimeout of [-1, Number.NaN]) {
      expect(() => createKeyedLimiter({ idleTimeout })).toThrow(
        new RangeError('Invalid idleTimeout'),
      )
    }
    expect(() => createKeyedLimiter({ concurrency: 0 })).toThrow(
      new RangeError('Invalid concurrency'),
    )
    expect(() => createKeyedLimiter({ rate: { limit: 0, interval: 1 } })).toThrow(RangeError)
    expect(() => createKeyedLimiter({ maxKeys: Infinity, idleTimeout: Infinity })).not.toThrow()
    expect(() => createKeyedLimiter({ maxKeys: 1, idleTimeout: 0 })).not.toThrow()
  })

  it('is exported from the root entry', () => {
    expect(root.createKeyedLimiter).toBe(createKeyedLimiter)
  })
})

describe('createKeyedLimiter: idleTimeout', () => {
  it('drops a key that has been idle for idleTimeout (default 60 000 ms)', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ clock })
    const a = keyed.get('a')
    await clock.advance(59_999)
    expect(keyed.size).toBe(1)
    expect(keyed.get('b')).toBeDefined()
    await clock.advance(1)
    expect(keyed.size).toBe(1)
    expect(keyed.get('a')).not.toBe(a)
  })

  it('counts idle time from the moment the last task settles', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ concurrency: 1, idleTimeout: 1000, clock })
    void keyed.run('a', task(clock, 100, 1))
    void keyed.run('a', task(clock, 100, 2))
    await clock.advance(1199)
    expect(keyed.size).toBe(1)
    await clock.advance(1)
    expect(keyed.size).toBe(0)
  })

  it('never drops a busy key, however long it runs or waits', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ concurrency: 1, idleTimeout: 10, clock })
    const a = keyed.get('a')
    const done = settle(keyed.run('a', task(clock, 1000, 'slow')))
    const queued = settle(keyed.run('a', task(clock, 1000, 'queued')))
    await clock.advance(1500)
    expect(keyed.size).toBe(1)
    expect(keyed.get('a')).toBe(a)
    await clock.advance(500)
    expect([done.value, queued.value]).toEqual(['slow', 'queued'])
    expect(keyed.size).toBe(1)
    await clock.advance(10)
    expect(keyed.size).toBe(0)
  })

  it('keeps a key that is busy with tasks run through get(key) directly', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ idleTimeout: 10, clock })
    const a = keyed.get('a')
    void a.run(task(clock, 100, 1))
    await clock.advance(50)
    expect(keyed.size).toBe(1)
    expect(keyed.get('a')).toBe(a)
    // Once its tasks settle, the key is idle and expires idleTimeout later.
    await clock.advance(50)
    expect(keyed.size).toBe(1)
    await clock.advance(10)
    expect(keyed.size).toBe(0)
  })

  it('keeps a key that gets a new task just as it becomes idle', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ idleTimeout: 10, clock })
    const a = keyed.get('a')
    const gate = deferred()
    const again = deferred()
    void a.run(() => gate.promise)
    // Runs before the keyed limiter sees `a` idle.
    void a.onIdle().then(() => keyed.run('a', () => again.promise))
    void keyed.run('a', async () => {})
    gate.resolve()
    await flush()
    expect(a.pending).toBe(1)
    await clock.advance(100)
    expect(keyed.get('a')).toBe(a)
    again.resolve()
    await flush()
    await clock.advance(10)
    expect(keyed.size).toBe(0)
  })

  it('get() and run() refresh the idle time', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ idleTimeout: 100, clock })
    const a = keyed.get('a')
    await clock.advance(90)
    expect(keyed.get('a')).toBe(a)
    await clock.advance(90)
    await keyed.run('a', async () => {})
    await clock.advance(90)
    expect(keyed.get('a')).toBe(a)
    await clock.advance(100)
    expect(keyed.size).toBe(0)
  })

  it('drops an idle key at the first access with idleTimeout 0', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ idleTimeout: 0, clock })
    const a = keyed.get('a')
    expect(keyed.size).toBe(0)
    expect(keyed.get('a')).not.toBe(a)
    await keyed.run('b', async () => {})
    await flush()
    expect(keyed.size).toBe(0)
  })

  it('never drops by time with idleTimeout Infinity', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ idleTimeout: Infinity, clock })
    keyed.get('a')
    await clock.advance(1e12)
    expect(keyed.size).toBe(1)
  })

  it('forgets a dropped key state: a new limiter starts with fresh options', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({
      rate: tokenBucket({ capacity: 1, refillPerSec: 0.001 }),
      idleTimeout: 100,
      clock,
    })
    keyed.get('a').pause()
    keyed.get('a').setConcurrency(1)
    await keyed.run('b', async () => {})
    await clock.advance(100)
    // A fresh `a` is not paused and has a full bucket.
    await expect(keyed.run('a', async () => 'fresh')).resolves.toBe('fresh')
  })

  it('leaves no timer pending: an idle keyed limiter keeps nothing alive', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ concurrency: 1, idleTimeout: 1000, clock })
    await Promise.all([keyed.run('a', task(clock, 10, 1)), clock.advance(10)])
    keyed.get('b')
    await flush()
    expect(keyed.size).toBe(2)
    expect(clock.timers).toBe(0)
  })

  it('schedules no real timer with the default clock', async () => {
    const spy = vi.spyOn(globalThis, 'setTimeout')
    const keyed = createKeyedLimiter({ concurrency: 2 })
    await Promise.all(Array.from({ length: 10 }, (_, i) => keyed.run(`k${i % 3}`, async () => i)))
    keyed.get('x')
    keyed.delete('k0')
    expect(keyed.size).toBe(3)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('createKeyedLimiter: maxKeys', () => {
  it('drops the least recently used idle key when a new key exceeds maxKeys (default 1000)', () => {
    const keyed = createKeyedLimiter<number>()
    const first = keyed.get(0)
    for (let i = 1; i < 1000; i++) keyed.get(i)
    expect(keyed.size).toBe(1000)
    keyed.get(1000)
    expect(keyed.size).toBe(1000)
    // Key 0 was the least recently used; key 1 is next.
    expect(keyed.get(0)).not.toBe(first)
    expect(keyed.size).toBe(1000)
  })

  it('counts get() and run() as use', async () => {
    const keyed = createKeyedLimiter({ maxKeys: 2 })
    const a = keyed.get('a')
    const b = keyed.get('b')
    keyed.get('a')
    keyed.get('c')
    expect(keyed.get('a')).toBe(a)
    expect(keyed.size).toBe(2)
    await keyed.run('c', async () => {})
    await flush()
    keyed.get('d')
    // `a` was used before `c` ran.
    expect(keyed.get('c')).not.toBe(b)
    expect(keyed.size).toBe(2)
  })

  it('never drops a busy key: size may exceed maxKeys until keys become idle', async () => {
    const keyed = createKeyedLimiter({ maxKeys: 2 })
    const gates = { a: deferred(), b: deferred(), c: deferred() }
    const a = keyed.get('a')
    for (const k of ['a', 'b', 'c'] as const) void keyed.run(k, () => gates[k].promise)
    expect(keyed.size).toBe(3)
    expect(keyed.get('a')).toBe(a)
    gates.b.resolve()
    await flush()
    // `b` became idle while there were too many keys: it is dropped at once.
    expect(keyed.size).toBe(2)
    expect(keyed.get('a')).toBe(a)
    gates.a.resolve()
    gates.c.resolve()
    await flush()
    expect(keyed.size).toBe(2)
  })

  it('skips busy keys when making room for a new key', async () => {
    const keyed = createKeyedLimiter({ maxKeys: 2 })
    const gate = deferred()
    const a = keyed.get('a')
    void keyed.run('a', () => gate.promise)
    const b = keyed.get('b')
    keyed.get('c')
    expect(keyed.size).toBe(2)
    expect(keyed.get('a')).toBe(a)
    expect(keyed.get('b')).not.toBe(b)
    gate.resolve()
    await flush()
  })

  it('skips keys busy through get(key).run, then drops them once idle', async () => {
    const keyed = createKeyedLimiter({ maxKeys: 1 })
    const gate = deferred()
    const a = keyed.get('a')
    void a.run(() => gate.promise)
    const b = keyed.get('b')
    // Two keys, one too many: the idle one goes, the busy one stays.
    expect(keyed.get('a')).toBe(a)
    expect(keyed.size).toBe(1)
    // A new idle key is dropped again at the next access while `a` is busy.
    expect(keyed.get('b')).not.toBe(b)
    expect(keyed.size).toBe(1)
    gate.resolve()
    await flush()
    expect(keyed.size).toBe(1)
    expect(keyed.get('a')).toBe(a)
  })

  it('keeps every key with maxKeys Infinity', () => {
    const keyed = createKeyedLimiter<number>({ maxKeys: Infinity })
    for (let i = 0; i < 5000; i++) keyed.get(i)
    expect(keyed.size).toBe(5000)
  })
})

describe('createKeyedLimiter: delete', () => {
  it('rejects queued tasks with QueueClearedError, lets running ones finish and forgets the key', async () => {
    const keyed = createKeyedLimiter({ concurrency: 1 })
    const gate = deferred<string>()
    const a = keyed.get('a')
    const running = settle(keyed.run('a', () => gate.promise))
    const queued = settle(keyed.run('a', async () => 'never'))
    keyed.delete('a')
    expect(keyed.size).toBe(0)
    await flush()
    expect(queued.error).toBeInstanceOf(QueueClearedError)
    expect(running.state).toBe('pending')
    const fresh = keyed.get('a')
    expect(fresh).not.toBe(a)
    gate.resolve('done')
    await flush()
    expect(running.value).toBe('done')
    // The old limiter going idle does not bring the deleted key back.
    expect(keyed.get('a')).toBe(fresh)
    expect(keyed.size).toBe(1)
  })

  it('ignores unknown keys', () => {
    const keyed = createKeyedLimiter()
    keyed.get('a')
    keyed.delete('b')
    expect(keyed.size).toBe(1)
  })
})

/** Counts `abort` listeners added to and removed from `signal`. */
function countListeners(signal: AbortSignal) {
  const add = vi.spyOn(signal, 'addEventListener')
  const remove = vi.spyOn(signal, 'removeEventListener')
  return {
    get added() {
      return add.mock.calls.filter(([type]) => type === 'abort').length
    },
    get removed() {
      return remove.mock.calls.filter(([type]) => type === 'abort').length
    },
  }
}

describe('createKeyedLimiter: abort', () => {
  it('rejects an already aborted signal without starting work or creating the key', async () => {
    const keyed = createKeyedLimiter()
    const fn = vi.fn<() => Promise<number>>(async () => 1)
    const reason = new Error('why')
    const error = await keyed.run('a', fn, { signal: AbortSignal.abort(reason) }).catch((e) => e)
    expect(error).toBeInstanceOf(AbortError)
    expect((error as AbortError).cause).toBe(reason)
    expect(fn).not.toHaveBeenCalled()
    expect(keyed.size).toBe(0)
  })

  it('removes an aborted queued task; the key becomes idle and expires', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ concurrency: 1, idleTimeout: 100, clock })
    const c = new AbortController()
    const listeners = countListeners(c.signal)
    const gate = deferred()
    void keyed.run('a', () => gate.promise)
    const queued = settle(keyed.run('a', async () => 1, { signal: c.signal }))
    c.abort()
    await flush()
    expect(queued.error).toBeInstanceOf(AbortError)
    expect(keyed.get('a').size).toBe(0)
    gate.resolve()
    await flush()
    await clock.advance(100)
    expect(keyed.size).toBe(0)
    expect(listeners.added).toBe(1)
    expect(listeners.removed).toBe(1)
  })

  it('aborts a running task; the key stays busy until fn settles', async () => {
    const clock = createTestClock()
    const keyed = createKeyedLimiter({ idleTimeout: 10, clock })
    const c = new AbortController()
    const run = settle(keyed.run('a', task(clock, 100, 1), { signal: c.signal }))
    const a = keyed.get('a')
    c.abort()
    await flush()
    expect(run.error).toBeInstanceOf(AbortError)
    await clock.advance(50)
    expect(keyed.get('a')).toBe(a)
    await clock.advance(60)
    expect(keyed.size).toBe(0)
  })

  it('shares one abort listener per key limiter for many tasks on one signal', async () => {
    const keyed = createKeyedLimiter({ concurrency: 1 })
    const c = new AbortController()
    const listeners = countListeners(c.signal)
    const runs = Array.from({ length: 3000 }, (_, i) =>
      keyed.run(`k${i % 3}`, async () => i, { signal: c.signal }),
    )
    expect(listeners.added).toBe(3)
    await Promise.all(runs)
    expect(listeners.removed).toBe(3)
  })
})

interface NodeLikeProcess {
  on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
}

describe('createKeyedLimiter: reliability', () => {
  it('leaves no abort listeners on a long-lived signal after 10 000 tasks over many keys', async () => {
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
    const keyed = createKeyedLimiter<number>({ concurrency: 2, maxKeys: 50, idleTimeout: 0 })
    const runs: Promise<unknown>[] = []
    for (let i = 0; i < 10_000; i++) {
      runs.push(
        keyed.run(
          i % 300,
          async () => {
            if (i % 7 === 0) throw new Error('x')
            return i
          },
          { signal, priority: i % 3 },
        ),
      )
      if (i % 1000 === 999) keyed.delete(i % 300)
    }
    await Promise.allSettled(runs)
    await flush()
    expect(keyed.size).toBe(0)
    expect(balance).toBe(0)
  })

  it('produces no unhandled rejections on any cancellation path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (globalThis as unknown as { process: NodeLikeProcess }).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      const keyed = createKeyedLimiter({
        concurrency: 1,
        rate: { limit: 1, interval: 10 },
        idleTimeout: 5,
        maxKeys: 1,
        clock,
      })
      const late = () =>
        new Promise<never>((_, reject) => clock.setTimeout(() => reject(new Error('late')), 50))
      const ctrls = Array.from({ length: 4 }, () => new AbortController())
      const runs = [
        keyed.run('a', late, { signal: ctrls[0]!.signal }), // aborted while running
        keyed.run('a', late, { signal: ctrls[1]!.signal }), // aborted while queued
        keyed.run('a', late, { signal: AbortSignal.abort() }), // aborted before queueing
        keyed.run('a', late), // deleted
        keyed.run('a', late, { signal: ctrls[2]!.signal }), // deleted, then aborted
        keyed.run('b', late), // cleared through get()
        keyed.run('b', late, { signal: ctrls[3]!.signal }), // aborted while waiting for the rate
      ].map((p) => p.catch((e: unknown) => e))
      await clock.advance(1)
      for (const c of ctrls.slice(0, 2)) c.abort()
      keyed.delete('a')
      ctrls[2]!.abort()
      ctrls[3]!.abort()
      keyed.get('b').clear()
      await clock.advance(1000)
      const results = await Promise.all(runs)
      expect(results.every((r) => r instanceof Error)).toBe(true)
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
      expect(keyed.size).toBe(0)
      expect(clock.timers).toBe(0)
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})

interface Op {
  at: number
  key: number
  duration: number
  abortAt: number | undefined
  kind: 'run' | 'get' | 'delete'
}

describe('createKeyedLimiter: properties', () => {
  it('never runs more than `concurrency` tasks of a live key; busy keys are never dropped', async () => {
    const op = fc.record({
      at: fc.integer({ min: 0, max: 60 }),
      key: fc.integer({ min: 0, max: 5 }),
      duration: fc.integer({ min: 0, max: 30 }),
      abortAt: fc.option(fc.integer({ min: 0, max: 80 }), { nil: undefined }),
      kind: fc.constantFrom('run', 'run', 'run', 'get', 'delete'),
    })
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 4 }),
        fc.integer({ min: 0, max: 40 }),
        fc.array(op, { maxLength: 30 }),
        async (concurrency, maxKeys, idleTimeout, ops: Op[]) => {
          const clock = createTestClock()
          const keyed = createKeyedLimiter<number>({ concurrency, maxKeys, idleTimeout, clock })
          // Running tasks per limiter instance: a dropped busy key would let a second limiter
          // for the same key start tasks while the first still runs them.
          const running = new Map<Limiter, number>()
          const busy = new Map<number, Set<Limiter>>()
          let violations = 0
          const outcomes: number[] = []
          for (const [i, o] of ops.entries()) {
            outcomes[i] = o.kind == 'run' ? 0 : 1
            const c = new AbortController()
            if (o.abortAt !== undefined) clock.setTimeout(() => c.abort(), o.abortAt)
            clock.setTimeout(() => {
              if (o.kind == 'get') return void keyed.get(o.key)
              if (o.kind == 'delete') {
                busy.delete(o.key)
                return keyed.delete(o.key)
              }
              keyed
                .run(
                  o.key,
                  () => {
                    // A busy key is never dropped, so `get` returns the limiter this task runs on.
                    const l = keyed.get(o.key)
                    running.set(l, (running.get(l) ?? 0) + 1)
                    const set = busy.get(o.key) ?? new Set()
                    busy.set(o.key, set.add(l))
                    if (set.size > 1 || running.get(l)! > concurrency) violations++
                    return new Promise<void>((resolve) =>
                      clock.setTimeout(() => {
                        running.set(l, running.get(l)! - 1)
                        if (!running.get(l)) busy.get(o.key)?.delete(l)
                        resolve()
                      }, o.duration),
                    )
                  },
                  { signal: c.signal },
                )
                .then(
                  () => (outcomes[i]! += 1),
                  () => (outcomes[i]! += 1),
                )
            }, o.at)
          }
          await clock.advance(1000)
          expect(violations).toBe(0)
          expect(outcomes.every((n) => n === 1)).toBe(true)
          expect(keyed.size).toBeLessThanOrEqual(idleTimeout >= 900 ? maxKeys : 0)
          expect(clock.timers).toBe(0)
        },
      ),
      { numRuns: 300 },
    )
  })
})

describe('createKeyedLimiter: types', () => {
  it('infers results and keys', () => {
    const keyed = createKeyedLimiter()
    expectTypeOf(keyed).toEqualTypeOf<KeyedLimiter<string>>()
    expectTypeOf(keyed.run('k', async () => 1)).toEqualTypeOf<Promise<number>>()
    expectTypeOf(keyed.run).parameter(1).parameter(0).toEqualTypeOf<AbortSignal>()
    expectTypeOf(keyed.get('k')).toEqualTypeOf<Limiter>()
    expectTypeOf(keyed.size).toEqualTypeOf<number>()
    const byId = createKeyedLimiter<number>({ concurrency: 1 })
    expectTypeOf(byId.run).parameter(0).toEqualTypeOf<number>()
    // @ts-expect-error: keys are numbers
    void byId.run('k', async () => 1).catch(() => {})
    expectTypeOf<KeyedLimiterOptions>().toMatchTypeOf<LimiterOptions>()
    expectTypeOf<KeyedLimiterOptions['maxKeys']>().toEqualTypeOf<number | undefined>()
    expectTypeOf<KeyedLimiterOptions['idleTimeout']>().toEqualTypeOf<number | undefined>()
    // A key limiter is a plain limiter.
    expectTypeOf(createLimiter()).toEqualTypeOf<Limiter>()
  })
})
