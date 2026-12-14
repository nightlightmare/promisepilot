import * as fc from 'fast-check'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { AbortError, QueueClearedError } from '../src/core/errors'
import { createLimiter, type Limiter, type RunOptions } from '../src/limiter/limiter'
import { createTestClock, flush, settle } from './helpers/clock'

/** Task the test settles by hand. */
function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Runs `n` hand-settled tasks and records start order. */
function manual(limiter: Limiter, n: number, opts: { priority?: number }[] = []) {
  const started: number[] = []
  const tasks = Array.from({ length: n }, () => deferred<number>())
  const results = tasks.map((t, i) =>
    settle(
      limiter.run(() => {
        started.push(i)
        return t.promise
      }, opts[i]),
    ),
  )
  return { started, tasks, results }
}

describe('createLimiter: concurrency', () => {
  it('runs at most `concurrency` tasks at once and resolves with their values', async () => {
    const limiter = createLimiter({ concurrency: 2 })
    const { started, tasks, results } = manual(limiter, 5)
    expect(started).toEqual([0, 1])
    expect(limiter.pending).toBe(2)
    expect(limiter.size).toBe(3)
    tasks[1]!.resolve(1)
    await flush()
    expect(started).toEqual([0, 1, 2])
    expect(results[1]!.value).toBe(1)
    for (const [i, t] of tasks.entries()) t.resolve(i)
    await flush()
    expect(started).toEqual([0, 1, 2, 3, 4])
    expect(results.map((r) => r.value)).toEqual([0, 1, 2, 3, 4])
    expect(limiter.pending).toBe(0)
    expect(limiter.size).toBe(0)
  })

  it('defaults to unlimited concurrency', () => {
    const limiter = createLimiter()
    const { started } = manual(limiter, 100)
    expect(started).toHaveLength(100)
    expect(limiter.pending).toBe(100)
  })

  it('passes task errors through and frees the slot', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const boom = new Error('boom')
    const a = settle(limiter.run(() => Promise.reject(boom)))
    const b = settle(
      limiter.run(() => {
        throw boom
      }),
    )
    const c = settle(limiter.run(async () => 'c'))
    await flush()
    expect(a.error).toBe(boom)
    expect(b.error).toBe(boom)
    expect(c.value).toBe('c')
  })

  it('gives every task a signal even without one', async () => {
    const limiter = createLimiter()
    let got: AbortSignal | undefined
    await limiter.run(async (signal) => {
      got = signal
    })
    expect(got).toBeInstanceOf(AbortSignal)
    expect(got!.aborted).toBe(false)
  })

  it('setConcurrency raises and lowers the limit on the fly', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const { started, tasks } = manual(limiter, 6)
    expect(started).toEqual([0])
    limiter.setConcurrency(3)
    expect(started).toEqual([0, 1, 2])
    limiter.setConcurrency(1)
    for (const t of tasks.slice(0, 3)) t.resolve(0)
    await flush()
    expect(started).toEqual([0, 1, 2, 3])
    expect(limiter.pending).toBe(1)
    limiter.setConcurrency(Infinity)
    expect(started).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('rejects invalid concurrency', () => {
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(() => createLimiter({ concurrency: bad })).toThrow(RangeError)
      expect(() => createLimiter().setConcurrency(bad)).toThrow(RangeError)
    }
  })

  it('handles a task that schedules another task from inside', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const inner = deferred<string>()
    const outer = limiter.run(async () => {
      // queued behind the running outer task
      void limiter.run(() => inner.promise)
      return 'outer'
    })
    await expect(outer).resolves.toBe('outer')
    expect(limiter.pending).toBe(1)
    inner.resolve('inner')
    await limiter.onIdle()
  })
})

describe('createLimiter: priority', () => {
  it('starts higher priority first and keeps FIFO for equal priority', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const prio = [0, 0, 1, 0, 5, 1, -1]
    const { started, tasks } = manual(
      limiter,
      prio.length,
      prio.map((priority) => ({ priority })),
    )
    for (const t of tasks) {
      t.resolve(0)
      // oxlint-disable-next-line no-await-in-loop -- one at a time on purpose
      await flush()
    }
    // Task 0 starts at once; the rest wait and go by priority, then insertion order.
    expect(started).toEqual([0, 4, 2, 5, 1, 3, 6])
  })

  it('wrap applies the given priority and keeps the signature', async () => {
    const limiter = createLimiter({ concurrency: 1, autoStart: false })
    const order: string[] = []
    const low = limiter.wrap(async (s: string) => {
      order.push(s)
      return s.length
    })
    const high = limiter.wrap(
      async (s: string, n: number) => {
        order.push(s)
        return n
      },
      { priority: 1 },
    )
    const all = Promise.all([low('a'), high('b', 2), low('cc')])
    limiter.resume()
    await expect(all).resolves.toEqual([1, 2, 2])
    expect(order).toEqual(['b', 'a', 'cc'])
    expectTypeOf(high).toEqualTypeOf<(s: string, n: number) => Promise<number>>()
    expectTypeOf(low).parameters.toEqualTypeOf<[string]>()
  })

  it('infers run result types', () => {
    const limiter = createLimiter()
    expectTypeOf(limiter.run(async () => 1)).toEqualTypeOf<Promise<number>>()
    expectTypeOf(limiter.run).parameter(0).parameter(0).toEqualTypeOf<AbortSignal>()
  })

  it('has no `key` run option (per-key limits are createKeyedLimiter)', () => {
    expectTypeOf<RunOptions>().toEqualTypeOf<{ priority?: number; signal?: AbortSignal }>()
  })
})

describe('createLimiter: rate', () => {
  it('allows at most `limit` starts in any sliding window of `interval`', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({ rate: { limit: 2, interval: 1000 }, clock })
    const starts: number[] = []
    const all = Promise.all(
      Array.from({ length: 5 }, () =>
        limiter.run(async () => {
          starts.push(clock.now())
        }),
      ),
    )
    expect(starts).toEqual([0, 0])
    await clock.advance(999)
    expect(starts).toEqual([0, 0])
    await clock.advance(1)
    expect(starts).toEqual([0, 0, 1000, 1000])
    await clock.advance(1000)
    await all
    expect(starts).toEqual([0, 0, 1000, 1000, 2000])
    expect(clock.timers).toBe(0)
  })

  it('slides: a start frees up exactly `interval` after it happened', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({ rate: { limit: 2, interval: 100 }, clock })
    const starts: number[] = []
    const go = () =>
      limiter.run(async () => {
        starts.push(clock.now())
      })
    void go()
    await clock.advance(30)
    void go()
    void go()
    void go()
    await clock.advance(200)
    expect(starts).toEqual([0, 30, 100, 130])
  })

  it('combines rate with concurrency', async () => {
    const clock = createTestClock()
    const limiter = createLimiter({ concurrency: 1, rate: { limit: 10, interval: 100 }, clock })
    const { started, tasks } = manual(limiter, 3)
    expect(started).toEqual([0])
    tasks[0]!.resolve(0)
    await flush()
    expect(started).toEqual([0, 1])
  })

  it('rejects an invalid rate', () => {
    for (const rate of [
      { limit: 0, interval: 1 },
      { limit: 1.5, interval: 1 },
      { limit: Infinity, interval: 1 },
      { limit: 1, interval: 0 },
      { limit: 1, interval: Infinity },
      { limit: 1, interval: Number.NaN },
    ]) {
      expect(() => createLimiter({ rate })).toThrow(RangeError)
    }
  })
})

describe('createLimiter: pause, resume, autoStart', () => {
  it('pause stops new starts without touching running tasks; resume continues', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const { started, tasks, results } = manual(limiter, 3)
    limiter.pause()
    tasks[0]!.resolve(0)
    await flush()
    expect(results[0]!.value).toBe(0)
    expect(started).toEqual([0])
    expect(limiter.size).toBe(2)
    limiter.resume()
    expect(started).toEqual([0, 1])
  })

  it('autoStart: false queues until resume()', () => {
    const limiter = createLimiter({ autoStart: false })
    const { started } = manual(limiter, 2)
    expect(started).toEqual([])
    expect(limiter.size).toBe(2)
    limiter.resume()
    expect(started).toEqual([0, 1])
  })
})

describe('createLimiter: clear', () => {
  it('rejects queued tasks with QueueClearedError and leaves running ones alone', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const { started, tasks, results } = manual(limiter, 3)
    const reason = new Error('shutdown')
    limiter.clear(reason)
    expect(limiter.size).toBe(0)
    await flush()
    for (const r of results.slice(1)) {
      expect(r.error).toBeInstanceOf(QueueClearedError)
      expect((r.error as Error).cause).toBe(reason)
    }
    expect(results[0]!.state).toBe('pending')
    tasks[0]!.resolve(7)
    await flush()
    expect(results[0]!.value).toBe(7)
    expect(started).toEqual([0])
  })

  it('removes the abort listeners of cleared tasks', () => {
    const limiter = createLimiter({ concurrency: 1, autoStart: false })
    const c = new AbortController()
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    void limiter.run(async () => {}, { signal: c.signal }).catch(() => {})
    limiter.clear()
    expect(remove).toHaveBeenCalledTimes(1)
  })
})

describe('createLimiter: abort', () => {
  it('rejects at once when the signal is already aborted, without queueing', async () => {
    const limiter = createLimiter()
    const fn = vi.fn<() => Promise<void>>()
    await expect(limiter.run(fn, { signal: AbortSignal.abort('r') })).rejects.toBeInstanceOf(
      AbortError,
    )
    expect(fn).not.toHaveBeenCalled()
    expect(limiter.size).toBe(0)
  })

  it('aborting a queued task removes it from the queue and no slot is lost', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const first = deferred()
    void limiter.run(() => first.promise)
    const c = new AbortController()
    const fn = vi.fn<() => Promise<string>>(async () => 'x')
    const aborted = settle(limiter.run(fn, { signal: c.signal }))
    const next = settle(limiter.run(async () => 'next'))
    expect(limiter.size).toBe(2)
    c.abort('why')
    expect(limiter.size).toBe(1)
    await flush()
    expect(aborted.error).toBeInstanceOf(AbortError)
    expect((aborted.error as AbortError).cause).toBe('why')
    first.resolve()
    await flush()
    expect(fn).not.toHaveBeenCalled()
    expect(next.value).toBe('next')
    expect(limiter.pending).toBe(0)
  })

  it('aborting a running task rejects at once, aborts its signal and holds the slot until it settles', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const c = new AbortController()
    const work = deferred<string>()
    let seen: AbortSignal | undefined
    const running = settle(
      limiter.run(
        (signal) => {
          seen = signal
          return work.promise
        },
        { signal: c.signal },
      ),
    )
    const queued = manual(limiter, 1)
    c.abort()
    await flush()
    expect(running.error).toBeInstanceOf(AbortError)
    expect(seen!.aborted).toBe(true)
    expect(limiter.pending).toBe(1)
    expect(queued.started).toEqual([])
    work.reject(new Error('late'))
    await flush()
    expect(queued.started).toEqual([0])
  })

  it('lets onEmpty and onIdle settle when the last queued task is aborted', async () => {
    const limiter = createLimiter({ autoStart: false })
    const c = new AbortController()
    void limiter.run(async () => {}, { signal: c.signal }).catch(() => {})
    const idle = settle(limiter.onIdle())
    const empty = settle(limiter.onEmpty())
    await flush()
    expect(idle.state).toBe('pending')
    c.abort()
    await flush()
    expect(idle.state).toBe('fulfilled')
    expect(empty.state).toBe('fulfilled')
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

describe('createLimiter: shared signal', () => {
  it('adds one abort listener for 20 000 queued tasks on the same signal', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const c = new AbortController()
    const listeners = countListeners(c.signal)
    const first = deferred()
    void limiter.run(() => first.promise)
    const runs: Promise<unknown>[] = []
    for (let i = 0; i < 20_000; i++) runs.push(limiter.run(async () => i, { signal: c.signal }))
    expect(limiter.size).toBe(20_000)
    expect(listeners.added).toBe(1)
    first.resolve()
    await Promise.all(runs)
    await limiter.onIdle()
    expect(listeners.added).toBe(1)
    expect(listeners.removed).toBe(1)
  })

  it('aborting a shared signal rejects its queued and running tasks and leaves others alone', async () => {
    const limiter = createLimiter({ concurrency: 2 })
    const c = new AbortController()
    const listeners = countListeners(c.signal)
    const work = deferred<string>()
    const other = deferred<string>()
    const shared = [
      settle(limiter.run(() => work.promise, { signal: c.signal })),
      settle(limiter.run(() => other.promise)),
      settle(limiter.run(async () => 'q1', { signal: c.signal, priority: 1 })),
      settle(limiter.run(async () => 'q2', { signal: c.signal })),
    ]
    const free = settle(limiter.run(async () => 'free'))
    expect(limiter.size).toBe(3)
    c.abort('stop')
    expect(limiter.size).toBe(1)
    await flush()
    for (const i of [0, 2, 3]) {
      expect(shared[i]!.error).toBeInstanceOf(AbortError)
      expect((shared[i]!.error as AbortError).cause).toBe('stop')
    }
    expect(listeners.removed).toBe(1)
    // The aborted running task still holds its slot until `fn` settles.
    expect(limiter.pending).toBe(2)
    expect(free.state).toBe('pending')
    work.resolve('late')
    await flush()
    expect(free.value).toBe('free')
    other.resolve('other')
    await flush()
    expect(shared[1]!.value).toBe('other')
    expect(listeners.added).toBe(1)
  })

  it('removes the listener once no task uses the signal and adds it again for new tasks', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const c = new AbortController()
    const listeners = countListeners(c.signal)
    const a = deferred()
    const b = deferred()
    void limiter.run(() => a.promise, { signal: c.signal })
    void limiter.run(() => b.promise, { signal: c.signal })
    a.resolve()
    await flush()
    expect(listeners.removed).toBe(0)
    b.resolve()
    await flush()
    expect(listeners).toMatchObject({ added: 1, removed: 1 })
    await limiter.run(async () => {}, { signal: c.signal })
    await flush()
    expect(listeners).toMatchObject({ added: 2, removed: 2 })
  })

  it('removes the shared listener when clear() drops the last tasks using it', () => {
    const limiter = createLimiter({ autoStart: false })
    const c = new AbortController()
    const listeners = countListeners(c.signal)
    for (let i = 0; i < 3; i++)
      void limiter.run(async () => {}, { signal: c.signal }).catch(() => {})
    limiter.clear()
    expect(listeners).toMatchObject({ added: 1, removed: 1 })
  })
})

describe('createLimiter: onIdle, onEmpty', () => {
  it('resolve at once when already idle or empty', async () => {
    const limiter = createLimiter()
    await expect(limiter.onIdle()).resolves.toBeUndefined()
    await expect(limiter.onEmpty()).resolves.toBeUndefined()
  })

  it('onEmpty waits for the queue to drain, onIdle also for running tasks', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const { tasks } = manual(limiter, 2)
    const empty = settle(limiter.onEmpty())
    const idle = settle(limiter.onIdle())
    tasks[0]!.resolve(0)
    await flush()
    expect(empty.state).toBe('fulfilled')
    expect(idle.state).toBe('pending')
    tasks[1]!.resolve(1)
    await flush()
    expect(idle.state).toBe('fulfilled')
  })

  it('onIdle stays pending while paused with queued tasks; clear settles it', async () => {
    const limiter = createLimiter({ autoStart: false })
    void limiter.run(async () => {}).catch(() => {})
    const idle = settle(limiter.onIdle())
    await flush()
    expect(idle.state).toBe('pending')
    limiter.clear()
    await flush()
    expect(idle.state).toBe('fulfilled')
  })
})

interface Sched {
  at: number
  duration: number
  priority: number
  abortAt: number | undefined
  fail: boolean
}

describe('createLimiter: properties', () => {
  it('never breaks concurrency or rate; every task settles exactly once; size + pending reach 0', async () => {
    const task = fc.record({
      at: fc.integer({ min: 0, max: 50 }),
      duration: fc.integer({ min: 0, max: 30 }),
      priority: fc.integer({ min: -2, max: 2 }),
      abortAt: fc.option(fc.integer({ min: 0, max: 80 }), { nil: undefined }),
      fail: fc.boolean(),
    })
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 4 }),
        fc.option(
          fc.record({
            limit: fc.integer({ min: 1, max: 3 }),
            interval: fc.integer({ min: 1, max: 20 }),
          }),
          { nil: undefined },
        ),
        fc.array(task, { maxLength: 25 }),
        async (concurrency, rate, schedule: Sched[]) => {
          const clock = createTestClock()
          const limiter = createLimiter({ concurrency, ...(rate && { rate }), clock })
          let running = 0
          let maxRunning = 0
          const starts: number[] = []
          const outcomes = schedule.map(() => 0)
          for (const [i, t] of schedule.entries()) {
            const c = new AbortController()
            if (t.abortAt !== undefined) clock.setTimeout(() => c.abort(), t.abortAt)
            clock.setTimeout(() => {
              limiter
                .run(
                  () => {
                    running += 1
                    maxRunning = Math.max(maxRunning, running)
                    starts.push(clock.now())
                    return new Promise<void>((resolve, reject) =>
                      clock.setTimeout(() => {
                        running -= 1
                        if (t.fail) reject(new Error('fail'))
                        else resolve()
                      }, t.duration),
                    )
                  },
                  { priority: t.priority, signal: c.signal },
                )
                .then(
                  () => (outcomes[i]! += 1),
                  () => (outcomes[i]! += 1),
                )
            }, t.at)
          }
          await clock.advance(10_000)
          expect(maxRunning).toBeLessThanOrEqual(concurrency)
          // Starts in the window [s, s + interval) opened by each start s.
          const { limit, interval } = rate ?? { limit: Infinity, interval: 0 }
          const busiest = Math.max(
            0,
            ...starts.map((s) => starts.filter((x) => x >= s && x < s + interval).length),
          )
          expect(busiest).toBeLessThanOrEqual(limit)
          expect(outcomes.every((n) => n === 1)).toBe(true)
          expect(limiter.size + limiter.pending).toBe(0)
        },
      ),
      { numRuns: 200 },
    )
  })
})

interface NodeLikeProcess {
  on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
}

describe('createLimiter: reliability', () => {
  it('leaves no abort listeners on a long-lived signal after 10 000 tasks', async () => {
    const add = EventTarget.prototype.addEventListener
    const remove = EventTarget.prototype.removeEventListener
    const controller = new AbortController()
    const signal = controller.signal
    let balance = 0
    signal.addEventListener = function (this: AbortSignal, ...args: Parameters<typeof add>) {
      balance += 1
      return add.apply(this, args)
    }
    signal.removeEventListener = function (this: AbortSignal, ...args: Parameters<typeof add>) {
      balance -= 1
      return remove.apply(this, args)
    }
    const limiter = createLimiter({ concurrency: 3 })
    const runs: Promise<unknown>[] = []
    for (let i = 0; i < 10_000; i++) {
      runs.push(
        limiter.run(
          async () => {
            if (i % 7 === 0) throw new Error('x')
            return i
          },
          { signal, priority: i % 3 },
        ),
      )
    }
    await Promise.allSettled(runs)
    await limiter.onIdle()
    expect(balance).toBe(0)
  })

  it('produces no unhandled rejections on any cancellation path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (globalThis as unknown as { process: NodeLikeProcess }).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      const limiter = createLimiter({ concurrency: 1, rate: { limit: 1, interval: 10 }, clock })
      const late = () =>
        new Promise<never>((_, reject) => clock.setTimeout(() => reject(new Error('late')), 50))
      const ctrls = Array.from({ length: 3 }, () => new AbortController())
      const runs = [
        limiter.run(late, { signal: ctrls[0]!.signal }), // aborted while running
        limiter.run(late, { signal: ctrls[1]!.signal }), // aborted while queued
        limiter.run(late, { signal: AbortSignal.abort() }), // aborted before queueing
        limiter.run(late), // cleared
        limiter.run(late, { signal: ctrls[2]!.signal }), // cleared, then aborted
      ].map((p) => p.catch((e: unknown) => e))
      await clock.advance(1)
      for (const c of ctrls.slice(0, 2)) c.abort()
      limiter.clear()
      ctrls[2]!.abort()
      await clock.advance(1000)
      await Promise.all(runs)
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})
