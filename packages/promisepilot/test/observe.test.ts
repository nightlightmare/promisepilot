import * as fc from 'fast-check'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { createBreaker, type Breaker } from '../src/breaker/index'
import { memoizeAsync, type MemoizedFn } from '../src/cache/index'
import type { Clock } from '../src/core/clock'
import { AbortError, BreakerOpenError, QueueClearedError, TimeoutError } from '../src/core/errors'
import { hedge } from '../src/hedge/index'
import * as root from '../src/index'
import {
  createKeyedLimiter,
  createLimiter,
  type KeyedLimiter,
  type Limiter,
} from '../src/limiter/index'
import { errorType, operation, outcome } from '../src/observe/emit'
import {
  observeBreaker,
  observeHedge,
  observeKeyedLimiter,
  observeLimiter,
  observeMemoized,
  observeRetry,
  type AttemptInfo,
  type ObserveOptions,
  type Observer,
  type OnEvent,
  type PilotAttributes,
  type PilotEvent,
} from '../src/observe/index'
import { retry } from '../src/retry/index'
import { createTestClock, flush, settle } from './helpers/clock'
import { deferred } from './helpers/deferred'

/** An observer that records every event. */
const recorder = () => {
  const events: PilotEvent[] = []
  const onEvent: OnEvent = (e) => events.push(e)
  return { events, onEvent }
}

/** Events grouped by operation id, in order. */
const byId = (events: PilotEvent[]) => {
  const map = new Map<number, PilotEvent[]>()
  for (const e of events) map.set(e.id, [...(map.get(e.id) ?? []), e])
  return map
}

/** An event without its id, with `promisepilot.` stripped from attribute names. */
const brief = (e: PilotEvent) => {
  const out: Record<string, unknown> = { type: e.type, time: e.time }
  for (const [k, v] of Object.entries(e.attributes)) {
    if (k != 'promisepilot.source') out[k.replace('promisepilot.', '')] = v
  }
  if ('error' in e) out.error = e.error
  return out
}

/** `fn` whose attempt `i` settles after `plan[i].d` ms: ok → `v<i>`, else `Error('e<i>')`. */
const planned = (clock: Clock, plan: { d: number; ok: boolean; deaf?: boolean }[]) => {
  let i = 0
  return (signal: AbortSignal): Promise<string> => {
    const n = i++
    const { d, ok, deaf } = plan[n] ?? { d: 0, ok: true }
    return new Promise((resolve, reject) => {
      const t = clock.setTimeout(() => (ok ? resolve(`v${n}`) : reject(new Error(`e${n}`))), d)
      if (!deaf) {
        signal.addEventListener(
          'abort',
          () => {
            clock.clearTimeout(t)
            reject(signal.reason)
          },
          { once: true },
        )
      }
    })
  }
}

describe('emit', () => {
  it('classifies outcomes by the error name', () => {
    expect(outcome(new AbortError())).toBe('aborted')
    expect(outcome(new DOMException('x', 'AbortError'))).toBe('aborted')
    expect(outcome(new TimeoutError())).toBe('timeout')
    expect(outcome(new BreakerOpenError(1))).toBe('rejected')
    expect(outcome(new QueueClearedError())).toBe('rejected')
    expect(outcome(new TypeError())).toBe('error')
    expect(outcome(undefined)).toBe('error')
    expect(outcome(null)).toBe('error')
    expect(outcome('AbortError')).toBe('error')
  })

  it('takes error.type from the name, or a thrown response status', () => {
    expect(errorType(new TypeError())).toBe('TypeError')
    expect(errorType(new Response(null, { status: 503 }))).toBe('503')
    expect(errorType({ status: 429 })).toBe('429')
    expect(errorType('boom')).toBe('_OTHER')
    expect(errorType(undefined)).toBe('_OTHER')
    expect(errorType(null)).toBe('_OTHER')
    expect(errorType({ name: 1 })).toBe('_OTHER')
  })

  it('gives every operation a new id', () => {
    const { events, onEvent } = recorder()
    operation(onEvent, {}, 'retry')
    operation({ onEvent }, {}, 'limiter')
    expect(events[1]!.id).toBe(events[0]!.id + 1)
  })

  it('reports a synchronous throw of the call and rethrows it', () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock(5)
    const error = new Error('sync')
    const op = operation(onEvent, { clock }, 'limiter')
    expect(() =>
      op.end(() => {
        throw error
      }),
    ).toThrow(error)
    expect(events.map(brief)).toEqual([
      { type: 'start', time: 5 },
      {
        type: 'finish',
        time: 5,
        attempts: 0,
        duration_ms: 0,
        outcome: 'error',
        'error.type': 'Error',
        error,
      },
    ])
  })

  it('uses Date.now without a clock', async () => {
    const { events, onEvent } = recorder()
    const before = Date.now()
    await observeRetry(onEvent)(async () => 1)
    expect(events[0]!.time).toBeGreaterThanOrEqual(before)
    expect(events.at(-1)!.time).toBeLessThanOrEqual(Date.now())
  })
})

describe('observeRetry', () => {
  it('reports a success with every attribute', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock(1000)
    const r = await observeRetry(onEvent, { name: 'users', clock })(async () => 'ok')
    expect(r).toBe('ok')
    const id = events[0]!.id
    const base = { 'promisepilot.source': 'retry', 'promisepilot.name': 'users' }
    expect(events).toEqual([
      { type: 'start', id, time: 1000, attributes: base },
      {
        type: 'attempt',
        id,
        time: 1000,
        attributes: {
          ...base,
          'promisepilot.attempt': 1,
          'promisepilot.duration_ms': 0,
          'promisepilot.outcome': 'success',
        },
      },
      {
        type: 'finish',
        id,
        time: 1000,
        attributes: {
          ...base,
          'promisepilot.attempts': 1,
          'promisepilot.duration_ms': 0,
          'promisepilot.outcome': 'success',
        },
      },
    ])
    expect('error' in events[2]!).toBe(false)
  })

  it('reports failed attempts and backoff waits; the caller onRetry still runs', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const onRetry = vi.fn<(err: unknown, ctx: object) => void>()
    const fn = planned(clock, [
      { d: 10, ok: false },
      { d: 20, ok: false },
      { d: 5, ok: true },
    ])
    const r = settle(
      observeRetry(onEvent, { clock })((ctx) => fn(ctx.signal), {
        minDelay: 100,
        jitter: 'none',
        clock,
        onRetry,
      }),
    )
    await clock.runAll()
    expect(r.value).toBe('v2')
    expect(onRetry).toHaveBeenCalledTimes(2)
    expect(onRetry.mock.calls[1]![1]).toMatchObject({ attempt: 2, delay: 200 })
    const e = events.map(brief)
    expect(e).toEqual([
      { type: 'start', time: 0 },
      {
        type: 'attempt',
        time: 10,
        attempt: 1,
        duration_ms: 10,
        outcome: 'error',
        'error.type': 'Error',
        error: expect.objectContaining({ message: 'e0' }),
      },
      { type: 'wait', time: 110, 'wait.kind': 'backoff', duration_ms: 100 },
      {
        type: 'attempt',
        time: 130,
        attempt: 2,
        duration_ms: 20,
        outcome: 'error',
        'error.type': 'Error',
        error: expect.objectContaining({ message: 'e1' }),
      },
      { type: 'wait', time: 330, 'wait.kind': 'backoff', duration_ms: 200 },
      { type: 'attempt', time: 335, attempt: 3, duration_ms: 5, outcome: 'success' },
      { type: 'finish', time: 335, attempts: 3, duration_ms: 335, outcome: 'success' },
    ])
  })

  it('reports a run that runs out of retries', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const r = settle(
      observeRetry(onEvent, { clock })(() => Promise.reject(new TypeError('net')), {
        retries: 1,
        minDelay: 0,
        clock,
      }),
    )
    await clock.runAll()
    expect(r.error).toMatchObject({ name: 'RetryError' })
    // A 0 ms pause is not reported.
    expect(events.map((e) => e.type)).toEqual(['start', 'attempt', 'attempt', 'finish'])
    expect(brief(events[3]!)).toEqual({
      type: 'finish',
      time: 0,
      attempts: 2,
      duration_ms: 0,
      outcome: 'error',
      'error.type': 'RetryError',
      error: r.error,
    })
  })

  it('does not report a pause cut by an abort', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const c = new AbortController()
    const r = settle(
      observeRetry(onEvent, { clock })(() => Promise.reject(new Error('x')), {
        minDelay: 100,
        jitter: 'none',
        clock,
        signal: c.signal,
      }),
    )
    await clock.advance(50)
    c.abort()
    await flush()
    expect(r.error).toBeInstanceOf(AbortError)
    expect(events.map((e) => e.type)).toEqual(['start', 'attempt', 'finish'])
    expect(brief(events[2]!)).toMatchObject({ time: 50, attempts: 1, outcome: 'aborted' })
    expect(clock.timers).toBe(0)
  })

  it('ends an attempt cut by attemptTimeout when the timeout hits, even if fn ignores it', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const fn = planned(clock, [
      { d: 100, ok: true, deaf: true },
      { d: 100, ok: true, deaf: true },
    ])
    const r = settle(
      observeRetry(onEvent, { clock })((ctx) => fn(ctx.signal), {
        retries: 1,
        attemptTimeout: 30,
        minDelay: 10,
        jitter: 'none',
        clock,
      }),
    )
    await clock.runAll()
    expect(r.error).toMatchObject({ name: 'RetryError' })
    expect(events.map(brief)).toEqual([
      { type: 'start', time: 0 },
      {
        type: 'attempt',
        time: 30,
        attempt: 1,
        duration_ms: 30,
        outcome: 'timeout',
        'error.type': 'TimeoutError',
        error: expect.any(TimeoutError),
      },
      { type: 'wait', time: 40, 'wait.kind': 'backoff', duration_ms: 10 },
      {
        type: 'attempt',
        time: 70,
        attempt: 2,
        duration_ms: 30,
        outcome: 'timeout',
        'error.type': 'TimeoutError',
        error: expect.any(TimeoutError),
      },
      {
        type: 'finish',
        time: 70,
        attempts: 2,
        duration_ms: 70,
        outcome: 'error',
        'error.type': 'RetryError',
        error: r.error,
      },
    ])
  })

  it('ends the running attempt with the run when the signal aborts it', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const c = new AbortController()
    const fn = planned(clock, [{ d: 100, ok: true, deaf: true }])
    const r = settle(
      observeRetry(onEvent, { clock })((ctx) => fn(ctx.signal), { clock, signal: c.signal }),
    )
    await clock.advance(20)
    c.abort('stop')
    await flush()
    expect(r.error).toBeInstanceOf(AbortError)
    expect(events.map(brief).slice(1)).toEqual([
      {
        type: 'attempt',
        time: 20,
        attempt: 1,
        duration_ms: 20,
        outcome: 'aborted',
        'error.type': 'AbortError',
        error: r.error,
      },
      {
        type: 'finish',
        time: 20,
        attempts: 1,
        duration_ms: 20,
        outcome: 'aborted',
        'error.type': 'AbortError',
        error: r.error,
      },
    ])
    // The late result of fn is ignored.
    await clock.runAll()
    expect(events).toHaveLength(3)
  })

  it('reports an already aborted signal as start and finish only', async () => {
    const { events, onEvent } = recorder()
    const fn = vi.fn<() => Promise<number>>(async () => 1)
    await expect(observeRetry(onEvent)(fn, { signal: AbortSignal.abort() })).rejects.toBeInstanceOf(
      AbortError,
    )
    expect(fn).not.toHaveBeenCalled()
    expect(events.map((e) => [e.type, e.attributes['promisepilot.outcome']])).toEqual([
      ['start', undefined],
      ['finish', 'aborted'],
    ])
    expect(events[1]!.attributes['promisepilot.attempts']).toBe(0)
  })

  it('reports a synchronous throw of fn as a failed attempt', async () => {
    const { events, onEvent } = recorder()
    const error = new RangeError('sync')
    const r = observeRetry(onEvent)(
      () => {
        throw error
      },
      { retries: 0 },
    )
    await expect(r).rejects.toMatchObject({ name: 'RetryError' })
    expect(brief(events[1]!)).toMatchObject({
      type: 'attempt',
      outcome: 'error',
      'error.type': 'RangeError',
      error,
    })
  })

  it('passes options through and keeps a StopRetry as is', async () => {
    const { onEvent } = recorder()
    const r = observeRetry(onEvent)(
      async () => {
        throw new Error('no')
      },
      { shouldRetry: () => false },
    )
    await expect(r).rejects.toThrow('no')
  })
})

describe('observeHedge', () => {
  it('reports every attempt; losers end aborted before finish', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const fn = planned(clock, [
      { d: 100, ok: true, deaf: true },
      { d: 10, ok: true },
    ])
    const r = settle(observeHedge(onEvent, { clock, name: 'h' })(fn, { delay: 20, clock }))
    await clock.runAll()
    expect(r.value).toBe('v1')
    expect(events.map(brief)).toEqual([
      { type: 'start', time: 0, name: 'h' },
      { type: 'attempt', time: 30, name: 'h', attempt: 2, duration_ms: 10, outcome: 'success' },
      {
        type: 'attempt',
        time: 30,
        name: 'h',
        attempt: 1,
        duration_ms: 30,
        outcome: 'aborted',
        'error.type': 'AbortError',
        error: expect.objectContaining({ message: 'Another attempt won' }),
      },
      {
        type: 'finish',
        time: 30,
        name: 'h',
        attempts: 2,
        duration_ms: 30,
        outcome: 'success',
      },
    ])
    expect(events.every((e) => e.attributes['promisepilot.source'] == 'hedge')).toBe(true)
  })

  it('reports losers that stop on abort as aborted too', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const fn = planned(clock, [
      { d: 100, ok: true },
      { d: 10, ok: true },
    ])
    const r = settle(observeHedge(onEvent, { clock })(fn, { delay: 20, clock }))
    await clock.runAll()
    await flush()
    expect(r.value).toBe('v1')
    const attempts = events.filter((e) => e.type == 'attempt').map(brief)
    expect(attempts.map((a) => [a.attempt, a.outcome])).toEqual([
      [2, 'success'],
      [1, 'aborted'],
    ])
    expect(events.at(-1)!.type).toBe('finish')
  })

  it('reports a hedge where every attempt fails', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const fn = planned(clock, [
      { d: 30, ok: false },
      { d: 30, ok: false },
    ])
    const r = settle(observeHedge(onEvent, { clock })(fn, { delay: 10, clock }))
    await clock.runAll()
    expect((r.error as Error).message).toBe('e0')
    expect(events.map((e) => [e.type, e.time, e.attributes['promisepilot.outcome']])).toEqual([
      ['start', 0, undefined],
      ['attempt', 30, 'error'],
      ['attempt', 40, 'error'],
      ['finish', 40, 'error'],
    ])
  })

  it('reports an abort with hedges in flight, and an already aborted signal', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const c = new AbortController()
    const fn = planned(clock, [
      { d: 100, ok: true, deaf: true },
      { d: 100, ok: true },
    ])
    const r = settle(observeHedge(onEvent, { clock })(fn, { delay: 10, clock, signal: c.signal }))
    await clock.advance(15)
    c.abort()
    await flush()
    expect(r.error).toBeInstanceOf(AbortError)
    expect(events.map((e) => [e.type, e.attributes['promisepilot.outcome']])).toEqual([
      ['start', undefined],
      ['attempt', 'aborted'],
      ['attempt', 'aborted'],
      ['finish', 'aborted'],
    ])
    events.length = 0
    await expect(
      observeHedge(onEvent)(fn, { delay: 1, signal: AbortSignal.abort() }),
    ).rejects.toBeInstanceOf(AbortError)
    expect(events.map((e) => e.type)).toEqual(['start', 'finish'])
  })

  it('reports invalid options as a failed operation', async () => {
    const { events, onEvent } = recorder()
    await expect(observeHedge(onEvent)(async () => 1, { delay: -1 })).rejects.toThrow(RangeError)
    expect(events.map((e) => e.type)).toEqual(['start', 'finish'])
  })
})

describe('observeLimiter', () => {
  it('reports a queue wait from run to the start of fn, then one attempt', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const limiter = observeLimiter(createLimiter({ concurrency: 1 }), onEvent, {
      clock,
      name: 'db',
    })
    const fn = planned(clock, [
      { d: 30, ok: true },
      { d: 10, ok: false },
    ])
    const a = settle(limiter.run(fn))
    await clock.advance(5)
    const b = settle(limiter.run(fn))
    await clock.runAll()
    expect(a.value).toBe('v0')
    expect((b.error as Error).message).toBe('e1')
    const [idA, idB] = [events[0]!.id, events[1]!.id]
    expect(idA).not.toBe(idB)
    expect(events.filter((e) => e.id == idA).map(brief)).toEqual([
      { type: 'start', time: 0, name: 'db' },
      { type: 'attempt', time: 30, name: 'db', attempt: 1, duration_ms: 30, outcome: 'success' },
      { type: 'finish', time: 30, name: 'db', attempts: 1, duration_ms: 30, outcome: 'success' },
    ])
    expect(events.filter((e) => e.id == idB).map(brief)).toEqual([
      { type: 'start', time: 5, name: 'db' },
      { type: 'wait', time: 30, name: 'db', 'wait.kind': 'queue', duration_ms: 25 },
      {
        type: 'attempt',
        time: 40,
        name: 'db',
        attempt: 1,
        duration_ms: 10,
        outcome: 'error',
        'error.type': 'Error',
        error: b.error,
      },
      {
        type: 'finish',
        time: 40,
        name: 'db',
        attempts: 1,
        duration_ms: 35,
        outcome: 'error',
        'error.type': 'Error',
        error: b.error,
      },
    ])
    expect(events.every((e) => e.attributes['promisepilot.source'] == 'limiter')).toBe(true)
  })

  it('reports a task aborted while queued as start and finish only', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const limiter = observeLimiter(createLimiter({ concurrency: 1 }), onEvent, { clock })
    const gate = deferred()
    void limiter.run(() => gate.promise)
    const c = new AbortController()
    const fn = vi.fn<() => Promise<number>>(async () => 1)
    const r = settle(limiter.run(fn, { signal: c.signal }))
    await clock.advance(10)
    c.abort()
    await flush()
    expect(r.error).toBeInstanceOf(AbortError)
    expect(fn).not.toHaveBeenCalled()
    const own = events.filter((e) => e.id == events.at(-1)!.id).map(brief)
    expect(own).toEqual([
      { type: 'start', time: 0 },
      {
        type: 'finish',
        time: 10,
        attempts: 0,
        duration_ms: 10,
        outcome: 'aborted',
        'error.type': 'AbortError',
        error: r.error,
      },
    ])
    gate.resolve()
    await flush()
  })

  it('ends a running task with its abort; cleared tasks finish rejected', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const limiter = observeLimiter(createLimiter({ concurrency: 1 }), onEvent, { clock })
    const c = new AbortController()
    const running = settle(limiter.run(() => new Promise(() => {}), { signal: c.signal }))
    const queued = settle(limiter.run(async () => 1))
    await clock.advance(5)
    c.abort('why')
    limiter.clear()
    await flush()
    expect(running.error).toBeInstanceOf(AbortError)
    expect(queued.error).toBeInstanceOf(QueueClearedError)
    expect(events.map((e) => [e.type, e.attributes['promisepilot.outcome']])).toEqual([
      ['start', undefined],
      ['start', undefined],
      ['attempt', 'aborted'],
      ['finish', 'aborted'],
      ['finish', 'rejected'],
    ])
    expect(events[2]!.error).toBe(running.error)
  })

  it('observes wrap, delegates every other member, and rejects already aborted signals', async () => {
    const { events, onEvent } = recorder()
    const inner = createLimiter({ concurrency: 2, autoStart: false })
    const limiter = observeLimiter(inner, onEvent)
    const add = limiter.wrap(async (a: number, b: number) => a + b)
    const r = settle(add(1, 2))
    expect(limiter.size).toBe(1)
    expect(limiter.concurrency).toBe(2)
    limiter.setConcurrency(3)
    expect(inner.concurrency).toBe(3)
    const empty = limiter.onEmpty()
    limiter.resume()
    expect(limiter.pending).toBe(1)
    await empty
    await limiter.onIdle()
    expect(r.value).toBe(3)
    limiter.pause()
    const p = settle(limiter.run(async () => 1))
    expect(inner.size).toBe(1)
    limiter.clear('x')
    await flush()
    expect(p.error).toBeInstanceOf(QueueClearedError)
    await expect(
      limiter.run(async () => 1, { signal: AbortSignal.abort() }),
    ).rejects.toBeInstanceOf(AbortError)
    expect(events.filter((e) => e.type == 'start')).toHaveLength(3)
    expect(events.filter((e) => e.type == 'finish')).toHaveLength(3)
  })

  it('binds delegated methods to the limiter, for class instances', async () => {
    class Counting implements Limiter {
      #inner = createLimiter()
      #runs = 0
      run<T>(fn: (signal: AbortSignal) => Promise<T>) {
        this.#runs++
        return this.#inner.run(fn)
      }
      wrap<A extends unknown[], T>(fn: (...args: A) => Promise<T>) {
        return (...args: A) => this.run(() => fn(...args))
      }
      pause() {
        this.#inner.pause()
      }
      resume() {
        this.#inner.resume()
      }
      clear() {
        this.#inner.clear()
      }
      onIdle() {
        return this.#inner.onIdle()
      }
      onEmpty() {
        return this.#inner.onEmpty()
      }
      get size() {
        return this.#runs
      }
      get pending() {
        return this.#inner.pending
      }
      get concurrency() {
        return this.#inner.concurrency
      }
      setConcurrency(n: number) {
        this.#inner.setConcurrency(n)
      }
    }
    const { onEvent } = recorder()
    const limiter = observeLimiter(new Counting(), onEvent)
    await limiter.run(async () => 1)
    expect(limiter.size).toBe(1)
    limiter.pause()
    limiter.resume()
    await limiter.onIdle()
    expect(limiter.toString()).toBe('[object Object]')
  })

  it('reports a limiter whose run throws synchronously', () => {
    const { events, onEvent } = recorder()
    const broken = {
      ...createLimiter(),
      run: () => {
        throw new Error('broken')
      },
    } as Limiter
    expect(() => observeLimiter(broken, onEvent).run(async () => 1)).toThrow('broken')
    expect(events.map((e) => e.type)).toEqual(['start', 'finish'])
  })
})

describe('observeKeyedLimiter', () => {
  it('emits the key only through keyAttribute', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const keyed = createKeyedLimiter<number>({ concurrency: 1, clock })
    const plain = observeKeyedLimiter(keyed, onEvent, { clock })
    await plain.run(1, async () => 'a')
    expect(events.every((e) => !('promisepilot.key' in e.attributes))).toBe(true)
    expect(events.every((e) => e.attributes['promisepilot.source'] == 'keyed_limiter')).toBe(true)
    events.length = 0
    const named = observeKeyedLimiter(keyed, onEvent, {
      clock,
      keyAttribute: (k) => (k > 0 ? `user-${k}` : undefined),
    })
    await named.run(7, async () => 'b')
    expect(events.map((e) => e.attributes['promisepilot.key'])).toEqual([
      'user-7',
      'user-7',
      'user-7',
    ])
    events.length = 0
    await named.run(-1, async () => 'c')
    expect(events.every((e) => !('promisepilot.key' in e.attributes))).toBe(true)
  })

  it('reports queue waits per key, aborted queued tasks and already aborted signals', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const keyed = observeKeyedLimiter(createKeyedLimiter({ concurrency: 1, clock }), onEvent, {
      clock,
    })
    const fn = planned(clock, [{ d: 20, ok: true }])
    const a = settle(keyed.run('k', fn))
    const b = settle(keyed.run('k', async () => 'b'))
    const c = new AbortController()
    const d = settle(keyed.run('k', async () => 'd', { signal: c.signal }))
    await clock.advance(10)
    c.abort()
    await clock.runAll()
    await expect(
      keyed.run('k', async () => 1, { signal: AbortSignal.abort() }),
    ).rejects.toBeInstanceOf(AbortError)
    expect([a.value, b.value, d.error]).toEqual(['v0', 'b', expect.any(AbortError)])
    const types = (n: number) =>
      events.filter((e) => e.id == events[n]!.id).map((e) => [e.type, e.time])
    expect(types(0)).toEqual([
      ['start', 0],
      ['attempt', 20],
      ['finish', 20],
    ])
    expect(types(1)).toEqual([
      ['start', 0],
      ['wait', 20],
      ['attempt', 20],
      ['finish', 20],
    ])
    expect(types(2)).toEqual([
      ['start', 0],
      ['finish', 10],
    ])
    expect(events.at(-1)!.attributes['promisepilot.outcome']).toBe('aborted')
  })

  it('get(key) returns an observed limiter; other members delegate', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const inner = createKeyedLimiter<string>({ clock })
    const keyed = observeKeyedLimiter(inner, onEvent, { clock, keyAttribute: (k) => k })
    const limiter = keyed.get('a')
    expect(await limiter.wrap(async (x: number) => x * 2)(21)).toBe(42)
    expect(events.map((e) => e.type)).toEqual(['start', 'attempt', 'finish'])
    expect(events[0]!.attributes).toEqual({
      'promisepilot.source': 'keyed_limiter',
      'promisepilot.key': 'a',
    })
    expect(limiter.pending).toBe(0)
    expect(keyed.size).toBe(1)
    keyed.delete('a')
    expect(inner.size).toBe(0)
  })
})

describe('observeBreaker', () => {
  it('carries the state on start; a refused call finishes rejected without an attempt', async () => {
    const { events, onEvent } = recorder()
    const clock = createTestClock()
    const breaker = observeBreaker(
      createBreaker({ failureThreshold: 1, resetTimeout: 100, clock }),
      onEvent,
      { clock, name: 'api' },
    )
    await expect(breaker.run(async () => Promise.reject(new Error('down')))).rejects.toThrow('down')
    expect(breaker.state).toBe('open')
    const fn = vi.fn<() => Promise<number>>(async () => 1)
    const refused = breaker.run(fn)
    await expect(refused).rejects.toBeInstanceOf(BreakerOpenError)
    expect(fn).not.toHaveBeenCalled()
    await clock.advance(100)
    expect(await breaker.wrap(async (x: number) => x + 1)(1)).toBe(2)
    const byOp = [...byId(events).values()].map((list) => list.map(brief))
    expect(byOp).toEqual([
      [
        { type: 'start', time: 0, name: 'api', 'breaker.state': 'closed' },
        expect.objectContaining({ type: 'attempt', outcome: 'error' }),
        expect.objectContaining({ type: 'finish', outcome: 'error' }),
      ],
      [
        { type: 'start', time: 0, name: 'api', 'breaker.state': 'open' },
        {
          type: 'finish',
          time: 0,
          name: 'api',
          attempts: 0,
          duration_ms: 0,
          outcome: 'rejected',
          'error.type': 'BreakerOpenError',
          error: expect.any(BreakerOpenError),
        },
      ],
      [
        { type: 'start', time: 100, name: 'api', 'breaker.state': 'half-open' },
        expect.objectContaining({ type: 'attempt', attempt: 1, outcome: 'success' }),
        expect.objectContaining({ type: 'finish', attempts: 1, outcome: 'success' }),
      ],
    ])
    expect(events.every((e) => e.attributes['promisepilot.source'] == 'breaker')).toBe(true)
  })

  it('delegates subscribe and reset; already aborted signals finish aborted', async () => {
    const { events, onEvent } = recorder()
    const inner = createBreaker({ failureThreshold: 1 })
    const breaker = observeBreaker(inner, onEvent)
    const states: string[] = []
    const off = breaker.subscribe((s) => states.push(s))
    await breaker.run(() => Promise.reject(new Error('x'))).catch(() => {})
    breaker.reset()
    off()
    expect(states).toEqual(['open', 'closed'])
    expect(inner.state).toBe('closed')
    events.length = 0
    await expect(
      breaker.run(async () => 1, { signal: AbortSignal.abort() }),
    ).rejects.toBeInstanceOf(AbortError)
    expect(events.map((e) => [e.type, e.attributes['promisepilot.outcome']])).toEqual([
      ['start', undefined],
      ['finish', 'aborted'],
    ])
  })
})

const boom: OnEvent = () => {
  throw new Error('logger down')
}
const ignore: OnEvent = () => {}

describe('around and onEvent', () => {
  it('around wraps every attempt exactly once and runs it inside', async () => {
    const clock = createTestClock()
    const infos: AttemptInfo[] = []
    let inside = 0
    const { events, onEvent } = recorder()
    const observer: Observer = {
      onEvent,
      around(info, fn) {
        infos.push(info)
        inside++
        try {
          return fn()
        } finally {
          inside--
        }
      },
    }
    const seen: number[] = []
    const r = settle(
      observeRetry(observer, { clock, name: 'n' })(
        async ({ attempt }) => {
          seen.push(inside)
          if (attempt < 3) throw new Error('again')
          return attempt
        },
        { minDelay: 1, jitter: 'none', clock },
      ),
    )
    await clock.runAll()
    expect(r.value).toBe(3)
    expect(seen).toEqual([1, 1, 1])
    const id = events[0]!.id
    expect(infos).toEqual(
      [1, 2, 3].map((attempt) => ({
        id,
        attempt,
        attributes: {
          'promisepilot.source': 'retry',
          'promisepilot.name': 'n',
          'promisepilot.attempt': attempt,
        },
      })),
    )
  })

  it('an exception from around fails that attempt', async () => {
    const { events, onEvent } = recorder()
    const error = new Error('around')
    let n = 0
    const observer: Observer = {
      onEvent,
      around: (_info, fn) => {
        if (n++ == 0) throw error
        return fn()
      },
    }
    const fn = vi.fn<() => Promise<string>>(async () => 'ok')
    expect(await observeRetry(observer)(fn, { minDelay: 0 })).toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(events[1]).toMatchObject({ type: 'attempt', error })
    const limiter = observeLimiter(createLimiter(), observer)
    n = 0
    await expect(limiter.run(fn)).rejects.toBe(error)
  })

  it('a throwing onEvent changes nothing', async () => {
    const clock = createTestClock()
    const r = settle(
      observeRetry(boom, { clock })(
        async ({ attempt }) => {
          if (attempt < 2) throw new Error('x')
          return 'ok'
        },
        { minDelay: 10, clock },
      ),
    )
    await clock.runAll()
    expect(r.value).toBe('ok')
    await expect(observeHedge(boom)(async () => 1, { delay: 1 })).resolves.toBe(1)
    await expect(observeLimiter(createLimiter(), boom).run(async () => 2)).resolves.toBe(2)
    await expect(observeBreaker(createBreaker(), boom).run(async () => 3)).resolves.toBe(3)
    await expect(
      observeKeyedLimiter(createKeyedLimiter(), { onEvent: boom }).run('k', async () => 4),
    ).resolves.toBe(4)
  })

  it('ids are unique across observers', async () => {
    const { events, onEvent } = recorder()
    await Promise.all([
      observeRetry(onEvent)(async () => 1),
      observeHedge(onEvent)(async () => 1, { delay: 1 }),
      observeLimiter(createLimiter(), onEvent).run(async () => 1),
      observeBreaker(createBreaker(), onEvent).run(async () => 1),
    ])
    const starts = events.filter((e) => e.type == 'start').map((e) => e.id)
    expect(new Set(starts).size).toBe(4)
  })
})

describe('observeMemoized', () => {
  /** A memoized `x * 10` that takes 10 ms, fails for negative `x`, with ttl 100 and swr 100. */
  const setup = (opts: ObserveOptions = {}) => {
    const clock = createTestClock()
    const { events, onEvent } = recorder()
    const fn = vi.fn<(x: number, signal: AbortSignal) => Promise<number>>(
      (x, signal) =>
        new Promise<number>((resolve, reject) => {
          const t = clock.setTimeout(() => (x < 0 ? reject(new Error('neg')) : resolve(x * 10)), 10)
          signal.addEventListener('abort', () => {
            clock.clearTimeout(t)
            reject(signal.reason)
          })
        }),
    )
    const inner = memoizeAsync(fn, { ttl: 100, staleWhileRevalidate: 100, clock })
    const m = observeMemoized(inner, onEvent, { clock, ...opts })
    return { clock, events, fn, inner, m }
  }
  const results = (events: PilotEvent[]) =>
    events.filter((e) => e.type == 'start').map((e) => e.attributes['promisepilot.cache.result'])

  it('reports miss, join, hit and stale; background refreshes are not reported', async () => {
    const { clock, events, fn, m } = setup({ name: 'users' })
    const first = settle(m(1))
    const joined = settle(m(1))
    await clock.advance(10)
    expect([first.value, joined.value]).toEqual([10, 10])
    await clock.advance(5)
    expect(await m(1)).toBe(10)
    await clock.advance(100)
    expect(await m(1)).toBe(10) // stale: one refresh starts
    await clock.advance(10)
    expect(fn).toHaveBeenCalledTimes(2)
    expect(results(events)).toEqual(['miss', 'join', 'hit', 'stale'])
    const byOp = [...byId(events).values()].map((list) => list.map(brief))
    expect(byOp).toEqual([
      [
        { type: 'start', time: 0, name: 'users', 'cache.result': 'miss' },
        {
          type: 'finish',
          time: 10,
          name: 'users',
          attempts: 0,
          duration_ms: 10,
          outcome: 'success',
        },
      ],
      [
        { type: 'start', time: 0, name: 'users', 'cache.result': 'join' },
        expect.objectContaining({ type: 'finish', time: 10, duration_ms: 10, outcome: 'success' }),
      ],
      [
        { type: 'start', time: 15, name: 'users', 'cache.result': 'hit' },
        expect.objectContaining({ type: 'finish', time: 15, duration_ms: 0, outcome: 'success' }),
      ],
      [
        { type: 'start', time: 115, name: 'users', 'cache.result': 'stale' },
        expect.objectContaining({ type: 'finish', time: 115, duration_ms: 0, outcome: 'success' }),
      ],
    ])
    expect(events.every((e) => e.attributes['promisepilot.source'] == 'cache')).toBe(true)
    expect(events.some((e) => e.type == 'wait' || e.type == 'attempt')).toBe(false)
  })

  it('reads the status without the caller signal, and reports failures', async () => {
    const { clock, events, inner, m } = setup()
    const status = vi.spyOn(inner, 'status')
    const c = new AbortController()
    const failed = settle(m(-1, c.signal))
    expect(status).toHaveBeenLastCalledWith(-1)
    await clock.advance(10)
    expect(failed.error).toEqual(new Error('neg'))
    expect(events.at(-1)).toMatchObject({
      type: 'finish',
      error: failed.error,
      attributes: { 'promisepilot.outcome': 'error', 'error.type': 'Error' },
    })
  })

  it('a caller abort finishes aborted; the call in flight is not reported', async () => {
    const { clock, events, fn, m } = setup()
    const c = new AbortController()
    const left = settle(m(1, c.signal))
    const stays = settle(m(1))
    await clock.advance(4)
    c.abort()
    await flush()
    expect(left.error).toBeInstanceOf(AbortError)
    await clock.advance(6)
    expect(stays.value).toBe(10)
    expect(fn).toHaveBeenCalledTimes(1)
    const finishes = events.filter((e) => e.type == 'finish').map(brief)
    expect(finishes).toEqual([
      {
        type: 'finish',
        time: 4,
        attempts: 0,
        duration_ms: 4,
        outcome: 'aborted',
        'error.type': 'AbortError',
        error: left.error,
      },
      expect.objectContaining({ time: 10, outcome: 'success' }),
    ])
  })

  it('an already aborted signal still gets a result and finishes aborted', async () => {
    const { clock, events, fn, m } = setup()
    await expect(m(1, AbortSignal.abort())).rejects.toBeInstanceOf(AbortError)
    const fresh = settle(m(2))
    await clock.advance(10)
    expect(fresh.value).toBe(20)
    await expect(m(2, AbortSignal.abort())).rejects.toBeInstanceOf(AbortError)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(
      [...byId(events).values()].map((list) =>
        list.map((e) => [
          e.type,
          e.attributes['promisepilot.cache.result'] ?? e.attributes['promisepilot.outcome'],
        ]),
      ),
    ).toEqual([
      [
        ['start', 'miss'],
        ['finish', 'aborted'],
      ],
      [
        ['start', 'miss'],
        ['finish', 'success'],
      ],
      [
        ['start', 'hit'],
        ['finish', 'aborted'],
      ],
    ])
  })

  it('a key that cannot be computed reports a miss and rejects as unobserved', async () => {
    const { events, onEvent } = recorder()
    const error = new Error('no key')
    const inner = memoizeAsync(async (x: number) => x, {
      key: (x) => {
        if (x < 0) throw error
        return x
      },
    })
    const m = observeMemoized(inner, onEvent)
    await expect(inner(-1)).rejects.toBe(error)
    await expect(m(-1)).rejects.toBe(error)
    expect(events.map((e) => e.attributes['promisepilot.cache.result'] ?? e.error)).toEqual([
      'miss',
      error,
    ])
  })

  it('delegates delete, clear, status and a live size', async () => {
    const { clock, inner, m } = setup()
    expect(m.size).toBe(0)
    const a = settle(m(1))
    expect(m.size).toBe(1)
    expect(m.status(1)).toBe('pending')
    await clock.advance(10)
    expect(a.value).toBe(10)
    void m(2)
    void m(3)
    await clock.advance(10)
    expect(m.size).toBe(3)
    expect(m.status(1)).toBe('fresh')
    m.delete(1)
    expect([inner.size, m.size, m.status(1)]).toEqual([2, 2, undefined])
    m.clear()
    expect([inner.size, m.size]).toEqual([0, 0])
    await clock.advance(1)
  })

  it('uses Date.now without a clock, and its result equals the unobserved one', async () => {
    const { events, onEvent } = recorder()
    const inner = memoizeAsync(async (x: number) => ({ x }))
    const m = observeMemoized(inner, onEvent)
    const before = Date.now()
    const v = await m(1)
    expect(v).toBe(await inner(1))
    expect(events[0]!.time).toBeGreaterThanOrEqual(before)
    expect(events[0]!.attributes).toEqual({
      'promisepilot.source': 'cache',
      'promisepilot.cache.result': 'miss',
    })
  })

  it('a throwing onEvent changes nothing', async () => {
    const inner = memoizeAsync(async (x: number) => x + 1)
    const m = observeMemoized(inner, { onEvent: boom })
    expect(await m(1)).toBe(2)
    expect(await m(1)).toBe(2)
    await expect(m(1, AbortSignal.abort())).rejects.toBeInstanceOf(AbortError)
    expect(m.size).toBe(1)
  })
})

describe('observe: types and entry', () => {
  it('returns drop-in types', () => {
    const o: Observer = ignore
    expectTypeOf(observeRetry(o)).toEqualTypeOf<typeof retry>()
    expectTypeOf(observeHedge(o)).toEqualTypeOf<typeof hedge>()
    expectTypeOf(observeLimiter(createLimiter(), o)).toEqualTypeOf<Limiter>()
    expectTypeOf(observeBreaker(createBreaker(), o)).toEqualTypeOf<Breaker>()
    const keyed = observeKeyedLimiter(createKeyedLimiter<number>(), o, {
      keyAttribute: (k) => `${k.toFixed(0)}`,
    })
    expectTypeOf(keyed).toEqualTypeOf<KeyedLimiter<number>>()
    const memo = memoizeAsync(async (a: string, b: number) => a.length + b)
    expectTypeOf(observeMemoized(memo, o)).toEqualTypeOf<MemoizedFn<[string, number], number>>()
    expectTypeOf(observeMemoized(memo, o)).toEqualTypeOf(memo)
    expectTypeOf(
      observeMemoized(
        memoizeAsync(async () => 'x'),
        o,
      ),
    ).toEqualTypeOf<MemoizedFn<[], string>>()
    // @ts-expect-error -- not a memoized function
    observeMemoized(async (a: string) => a, o)
    expectTypeOf<ObserveOptions>().toEqualTypeOf<{ name?: string; clock?: Clock }>()
    expectTypeOf<PilotAttributes>().toEqualTypeOf<Record<string, string | number | boolean>>()
    expectTypeOf<PilotEvent['type']>().toEqualTypeOf<'start' | 'wait' | 'attempt' | 'finish'>()
    // @ts-expect-error -- keys are numbers
    observeKeyedLimiter(createKeyedLimiter<number>(), o, { keyAttribute: (k: string) => k })
  })

  it('is not re-exported from the root entry', () => {
    expect('observeRetry' in root).toBe(false)
    expect('observeLimiter' in root).toBe(false)
    expect('observeMemoized' in root).toBe(false)
  })
})

// ---------- Properties ----------

interface Step {
  d: number
  ok: boolean
  deaf: boolean
}
interface Scenario {
  source: 'retry' | 'hedge' | 'limiter' | 'breaker' | 'cache'
  /** Per operation: when it is called, its attempts, and when its signal aborts (if ever). */
  ops: { at: number; steps: Step[]; abortAt: number | undefined }[]
  delay: number
}

/** Runs a scenario on a fresh clock; returns each call's outcome and the events. */
async function play(s: Scenario, observe: boolean) {
  const clock = createTestClock()
  const { events, onEvent } = recorder()
  const opts = { clock }
  const limiter = createLimiter({ concurrency: 1 })
  const breaker = createBreaker({ failureThreshold: 2, resetTimeout: 25, clock })
  const r = observeRetry(onEvent, opts)
  const h = observeHedge(onEvent, opts)
  const runRetry = observe ? r : retry
  const runHedge = observe ? h : hedge
  const l = observe ? observeLimiter(limiter, onEvent, opts) : limiter
  const b = observe ? observeBreaker(breaker, onEvent, opts) : breaker
  // Operations share keys `i % 2`: a call of operation `i` runs its first step.
  const memo = memoizeAsync(
    (i: number, signal: AbortSignal) => planned(clock, s.ops[i]!.steps)(signal),
    { key: (i) => i % 2, ttl: s.delay, staleWhileRevalidate: 20, clock },
  )
  const m = observe ? observeMemoized(memo, onEvent, opts) : memo
  let op = 0
  const results: Promise<string>[] = []
  for (const { at, steps, abortAt } of s.ops) {
    const i = op++
    const c = new AbortController()
    if (abortAt !== undefined) clock.setTimeout(() => c.abort(), abortAt)
    clock.setTimeout(() => {
      const fn = planned(clock, steps)
      const signal = c.signal
      const call =
        s.source == 'retry'
          ? runRetry((ctx) => fn(ctx.signal), {
              retries: steps.length - 1,
              minDelay: s.delay,
              jitter: 'none',
              attemptTimeout: 40,
              signal,
              clock,
            })
          : s.source == 'hedge'
            ? runHedge(fn, { delay: s.delay, maxHedges: steps.length - 1, signal, clock })
            : s.source == 'limiter'
              ? l.run(fn, { signal })
              : s.source == 'breaker'
                ? b.run(fn, { signal })
                : m(i, signal)
      results.push(
        call.then(
          (v) => `ok ${v}`,
          (e: Error) => `${e.name} ${e.message}`,
        ),
      )
    }, at)
  }
  await clock.runAll()
  await flush()
  await clock.runAll()
  return { outcomes: await Promise.all(results), events, timers: clock.timers }
}

const step = fc.record({
  d: fc.integer({ min: 0, max: 60 }),
  ok: fc.boolean(),
  deaf: fc.boolean(),
})
const scenario = fc.record({
  source: fc.constantFrom('retry', 'hedge', 'limiter', 'breaker', 'cache' as const),
  ops: fc.array(
    fc.record({
      at: fc.integer({ min: 0, max: 50 }),
      steps: fc.array(step, { minLength: 1, maxLength: 4 }),
      abortAt: fc.option(fc.integer({ min: 0, max: 120 }), { nil: undefined }),
    }),
    { minLength: 1, maxLength: 4 },
  ),
  delay: fc.integer({ min: 0, max: 30 }),
}) as fc.Arbitrary<Scenario>

describe('observe: properties', () => {
  it('one finish per start, unique ids, attempts 1..n, ordered times, unchanged results', async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        const plain = await play(s, false)
        const seen = await play(s, true)
        expect(seen.outcomes).toEqual(plain.outcomes)
        expect(seen.timers).toBe(0)
        const groups = byId(seen.events)
        expect(groups.size).toBe(s.ops.length)
        for (const list of groups.values()) {
          expect(list[0]!.type).toBe('start')
          expect(list.at(-1)!.type).toBe('finish')
          expect(list.filter((e) => e.type == 'start' || e.type == 'finish')).toHaveLength(2)
          const n = list.at(-1)!.attributes['promisepilot.attempts']
          const attempts = list
            .filter((e) => e.type == 'attempt')
            .map((e) => e.attributes['promisepilot.attempt'] as number)
            // oxlint-disable-next-line unicorn/no-array-sort -- sorts a copy; toSorted is ES2023
            .sort((a, b) => a - b)
          expect(attempts).toEqual(Array.from({ length: n as number }, (_, i) => i + 1))
          const times = list.map((e) => e.time)
          // oxlint-disable-next-line unicorn/no-array-sort -- sorts a copy; toSorted is ES2023
          expect(times).toEqual([...times].sort((a, b) => a - b))
          const durations = (type: string): number[] =>
            list
              .filter((e) => e.type == type)
              .map((e) => e.attributes['promisepilot.duration_ms'] as number)
          // Durations are measured; waits of 0 ms are not reported.
          expect(durations('wait').every((d) => d > 0)).toBe(true)
          expect(durations('attempt').every((d) => d >= 0)).toBe(true)
          expect(durations('finish').every((d) => d >= 0)).toBe(true)
          // Cache operations: a result on start, no attempts, and a value from the cache at once.
          const result = list[0]!.attributes['promisepilot.cache.result']
          const cached = result == 'hit' || result == 'stale'
          expect(result !== undefined).toBe(s.source == 'cache')
          expect([undefined, 'hit', 'stale', 'join', 'miss']).toContain(result)
          expect(s.source != 'cache' || n === 0).toBe(true)
          expect(!cached || durations('finish')[0] === 0).toBe(true)
        }
      }),
      { numRuns: 150 },
    )
  })
})

// ---------- Reliability ----------

/** Counts `abort` listeners added to and removed from `signal` (cheaper than a spy). */
const countListeners = (signal: AbortSignal) => {
  let added = 0
  let removed = 0
  const { addEventListener: add, removeEventListener: remove } = signal
  signal.addEventListener = function (this: AbortSignal, ...args: Parameters<typeof add>) {
    added++
    return add.apply(this, args)
  }
  signal.removeEventListener = function (this: AbortSignal, ...args: Parameters<typeof add>) {
    removed++
    return remove.apply(this, args)
  }
  return () => [added, removed]
}

describe('observe: reliability', () => {
  const N = 10_000
  const cases: [string, (signal: AbortSignal, o: boolean) => Promise<unknown>][] = []
  const onEvent = ignore
  const lim = createLimiter({ concurrency: 4 })
  const oLim = observeLimiter(lim, onEvent)
  const keyed = createKeyedLimiter({ concurrency: 4 })
  const oKeyed = observeKeyedLimiter(keyed, onEvent)
  const br = createBreaker()
  const oBr = observeBreaker(br, onEvent)
  const oRetry = observeRetry(onEvent)
  const oHedge = observeHedge(onEvent)
  // A new key per call: every call is a miss that runs `fn` and waits on the caller signal.
  let n = 0
  const memo = memoizeAsync(async (_i: number) => 1, { maxKeys: 10 })
  const oMemo = observeMemoized(memo, onEvent)
  cases.push(
    ['retry', (signal, o) => (o ? oRetry : retry)(async () => 1, { signal })],
    ['hedge', (signal, o) => (o ? oHedge : hedge)(async () => 1, { delay: 1000, signal })],
    ['limiter', (signal, o) => (o ? oLim : lim).run(async () => 1, { signal })],
    ['keyed limiter', (signal, o) => (o ? oKeyed : keyed).run('k', async () => 1, { signal })],
    ['breaker', (signal, o) => (o ? oBr : br).run(async () => 1, { signal })],
    ['memoized', (signal, o) => (o ? oMemo : memo)(n++, ...(signal ? [signal] : []))],
  )

  it.each(cases)(
    '%s: 10 000 operations on one signal leave no listener behind',
    async (_name, call) => {
      for (const observed of [false, true]) {
        const c = new AbortController()
        const count = countListeners(c.signal)
        for (let i = 0; i < N; i++) {
          // oxlint-disable-next-line no-await-in-loop -- sequential, counts listeners not time
          await call(c.signal, observed)
        }
        // oxlint-disable-next-line no-await-in-loop -- one round at a time
        await flush()
        const [added, removed] = count()
        expect(added).toBe(removed)
        expect(added).toBeLessThanOrEqual(N)
      }
    },
    30_000,
  )

  it.each(cases)('%s: observed operations add no listener of their own', async (_n, call) => {
    // Without a signal, none of the primitives listens to anything; nor may the observer.
    const add = vi.spyOn(EventTarget.prototype, 'addEventListener')
    try {
      for (let i = 0; i < 100; i++) {
        // oxlint-disable-next-line no-await-in-loop -- sequential
        await call(undefined as unknown as AbortSignal, true)
      }
      expect(add).not.toHaveBeenCalled()
    } finally {
      add.mockRestore()
    }
  })

  it('observers set no timer', async () => {
    const clock = createTestClock()
    const before = clock.timers
    const opts = { clock }
    const gate = deferred()
    const lim1 = observeLimiter(createLimiter({ concurrency: 1 }), onEvent, opts)
    void lim1.run(() => gate.promise)
    const queuedTask = settle(lim1.run(async () => 1))
    void observeBreaker(createBreaker({ clock }), onEvent, opts).run(() => gate.promise)
    expect(clock.timers).toBe(before)
    gate.resolve()
    await flush()
    expect(queuedTask.value).toBe(1)
  })

  interface NodeLikeProcess {
    on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
    off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  }

  it('produces no unhandled rejections on any cancellation path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const proc = (globalThis as unknown as { process: NodeLikeProcess }).process
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      const handled: Promise<unknown>[] = []
      const call = (p: Promise<unknown>) => handled.push(p.catch((e: unknown) => e))
      const opts = { clock }
      // Every attempt rejects on abort and, if still running, rejects again later.
      const fn = (signal: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason))
          clock.setTimeout(() => reject(new Error('late')), 15)
        })
      const observer: Observer = {
        onEvent: () => {
          throw new Error('observer')
        },
        around: (_i, f) => f(),
      }
      const ctrls = Array.from({ length: 8 }, () => new AbortController())
      const s = (i: number) => ctrls[i]!.signal
      const r = observeRetry(observer, opts)
      call(r((ctx) => fn(ctx.signal), { clock, signal: AbortSignal.abort() }))
      call(r((ctx) => fn(ctx.signal), { clock, minDelay: 50, signal: s(0) })) // abort in backoff
      call(r((ctx) => fn(ctx.signal), { clock, attemptTimeout: 5, signal: s(1) }))
      const h = observeHedge(observer, opts)
      call(h(fn, { delay: 5, maxHedges: 2, clock, signal: s(2) }))
      call(h(fn, { delay: -1 }))
      const lim1 = observeLimiter(createLimiter({ concurrency: 1 }), observer, opts)
      call(lim1.run(fn, { signal: s(3) })) // running, aborted
      call(lim1.run(fn, { signal: s(4) })) // queued, aborted
      call(lim1.run(fn)) // cleared
      const keyed1 = observeKeyedLimiter(createKeyedLimiter({ concurrency: 1 }), observer, opts)
      call(keyed1.run('k', fn, { signal: s(5) }))
      call(keyed1.get('k').run(fn, { signal: s(6) }))
      const br1 = observeBreaker(createBreaker({ failureThreshold: 1, clock }), observer, opts)
      call(br1.run(fn, { signal: s(7) }))
      call(br1.run(fn)) // refused only once opened; runs now
      let calls = 0
      const memo1 = observeMemoized(
        memoizeAsync(
          (_k: string, signal: AbortSignal) => (calls++ ? fn(signal) : Promise.resolve('v')),
          { ttl: 0, staleWhileRevalidate: 100, clock },
        ),
        observer,
        opts,
      )
      call(memo1('b')) // stored, stale at once
      call(memo1('a', AbortSignal.abort())) // already aborted
      call(memo1('a', s(3))) // its only waiter leaves: the shared call is cancelled
      await clock.advance(10)
      call(memo1('b')) // stale: its background refresh fails later, unreported
      for (const c of ctrls.slice(3)) c.abort()
      lim1.clear()
      await clock.advance(30)
      ctrls[0]!.abort()
      ctrls[1]!.abort()
      ctrls[2]!.abort()
      call(br1.run(fn)) // refused
      await clock.runAll()
      await Promise.all(handled)
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})
