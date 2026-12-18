// End to end: the core's observers and `createFetch` drive `otelObserver` with a real SDK tracer.
import { SpanStatusCode, trace } from '@opentelemetry/api'
import { createBreaker } from 'promisepilot/breaker'
import { memoizeAsync } from 'promisepilot/cache'
import { createFetch } from 'promisepilot/fetch'
import { createKeyedLimiter, createLimiter } from 'promisepilot/limiter'
import {
  observeBreaker,
  observeHedge,
  observeKeyedLimiter,
  observeLimiter,
  observeMemoized,
  observeRetry,
} from 'promisepilot/observe'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { otelObserver } from '../src/index'
import { byName, idOf, ms, parentOf, setup } from './helpers'

const env = setup()
afterEach(() => env.reset())
afterAll(() => env.teardown())

const P = 'promisepilot.'
const sleep = (t: number) => new Promise((r) => setTimeout(r, t))

/** Runs `fn` inside an active `parent` span and ends it; returns its result and the span. */
const inParent = async <T>(fn: () => Promise<T>) =>
  env.tracer.startActiveSpan('parent', async (span) => {
    try {
      return await fn()
    } finally {
      span.end()
    }
  })

describe('otelObserver end to end', () => {
  it('observeRetry: one operation span, an attempt span per try, backoff waits, inner spans', async () => {
    const otel = otelObserver({ tracer: env.tracer })
    const retry = observeRetry(otel, { name: 'users' })
    const value = await inParent(() =>
      retry(
        async ({ attempt }) => {
          // A client span created inside the attempt nests under it.
          env.tracer.startActiveSpan('GET /users', (s) => s.end())
          if (attempt < 3) throw new Error(`flaky ${attempt}`)
          return 'ok'
        },
        { retries: 3, minDelay: 5, maxDelay: 5, jitter: 'none' },
      ),
    )
    expect(value).toBe('ok')
    const spans = env.spans()
    const [parent] = byName(spans, 'parent')
    const [op] = byName(spans, 'users')
    const attempts = byName(spans, 'users attempt')
    const inner = byName(spans, 'GET /users')
    expect(parentOf(op!)).toBe(idOf(parent!))
    expect(attempts.map((s) => s.attributes[P + 'attempt'])).toEqual([1, 2, 3])
    expect(attempts.map((s) => s.status.code)).toEqual([
      SpanStatusCode.ERROR,
      SpanStatusCode.ERROR,
      SpanStatusCode.UNSET,
    ])
    for (const [i, a] of attempts.entries()) {
      expect(parentOf(a)).toBe(idOf(op!))
      expect(parentOf(inner[i]!)).toBe(idOf(a))
    }
    expect(attempts[0]!.events[0]!.attributes!['exception.message']).toBe('flaky 1')
    expect(op!.status.code).toBe(SpanStatusCode.UNSET)
    expect(op!.attributes).toMatchObject({
      [P + 'source']: 'retry',
      [P + 'attempts']: 3,
      [P + 'outcome']: 'success',
    })
    const waits = op!.events.filter((e) => e.name == P + 'wait')
    expect(waits).toHaveLength(2)
    for (const [i, w] of waits.entries()) {
      expect(w.attributes![P + 'wait.kind']).toBe('backoff')
      // A wait starts when the attempt before it ended.
      expect(ms(w.time)).toBeGreaterThanOrEqual(ms(attempts[i]!.endTime) - 1)
    }
    // The operation span covers its attempts.
    expect(ms(op!.startTime)).toBeLessThanOrEqual(ms(attempts[0]!.startTime))
    expect(ms(op!.endTime)).toBeGreaterThanOrEqual(ms(attempts[2]!.endTime))
  })

  it('observeRetry: a failure that runs out of retries is an ERROR with the RetryError', async () => {
    const retry = observeRetry(otelObserver({ tracer: env.tracer }))
    await expect(
      // A fixed wait longer than a Date.now() tick, so the wait event is always reported.
      retry(() => Promise.reject(new Error('down')), { retries: 1, minDelay: 20, jitter: 'none' }),
    ).rejects.toMatchObject({ name: 'RetryError' })
    const [op] = byName(env.spans(), 'promisepilot.retry')
    expect(op!.status.code).toBe(SpanStatusCode.ERROR)
    expect(op!.attributes).toMatchObject({ [P + 'outcome']: 'error', 'error.type': 'RetryError' })
    expect(op!.events.map((e) => e.name)).toEqual([P + 'wait', 'exception'])
    expect(byName(env.spans(), 'promisepilot.retry attempt')).toHaveLength(2)
  })

  it('observeHedge: the losing attempt ends aborted, with the status unset', async () => {
    const hedge = observeHedge(otelObserver({ tracer: env.tracer }))
    let n = 0
    const value = await hedge(
      (signal) => {
        const mine = ++n
        return new Promise<number>((resolve, reject) => {
          if (mine == 2) return void setTimeout(() => resolve(mine), 1)
          signal.addEventListener('abort', () => reject(signal.reason))
        })
      },
      { delay: 5 },
    )
    expect(value).toBe(2)
    const spans = env.spans()
    const [op] = byName(spans, 'promisepilot.hedge')
    const attempts = byName(spans, 'promisepilot.hedge attempt')
    expect(attempts.map((s) => [s.attributes[P + 'attempt'], s.attributes[P + 'outcome']])).toEqual(
      [
        [2, 'success'],
        [1, 'aborted'],
      ],
    )
    expect(attempts.every((s) => s.status.code == SpanStatusCode.UNSET)).toBe(true)
    expect(attempts.every((s) => parentOf(s) == idOf(op!))).toBe(true)
    expect(op!.status.code).toBe(SpanStatusCode.UNSET)
  })

  it('observeLimiter: a queue wait and one attempt per task', async () => {
    const limiter = observeLimiter(
      createLimiter({ concurrency: 1 }),
      otelObserver({ tracer: env.tracer }),
      { name: 'db' },
    )
    await Promise.all([limiter.run(() => sleep(5)), limiter.run(() => sleep(1))])
    const spans = env.spans()
    const ops = byName(spans, 'db')
    expect(ops).toHaveLength(2)
    expect(byName(spans, 'db attempt')).toHaveLength(2)
    // The second task queued behind the first.
    const queued = ops
      .flatMap((s) => s.events)
      .filter((e) => e.attributes![P + 'wait.kind'] == 'queue')
    expect(queued.length).toBeGreaterThanOrEqual(1)
    expect(ops.every((s) => s.attributes[P + 'source'] == 'limiter')).toBe(true)
  })

  it('observeKeyedLimiter: the key attribute on the spans', async () => {
    const limiter = observeKeyedLimiter(
      createKeyedLimiter<string>({ concurrency: 1 }),
      otelObserver({ tracer: env.tracer }),
      { keyAttribute: (k) => k },
    )
    await limiter.run('tenant-a', async () => 1)
    const [op] = byName(env.spans(), 'promisepilot.keyed_limiter')
    expect(op!.attributes[P + 'key']).toBe('tenant-a')
  })

  it('observeBreaker: a refused call is a rejected ERROR span with no attempt', async () => {
    const breaker = observeBreaker(
      createBreaker({ failureThreshold: 1, resetTimeout: 60_000 }),
      otelObserver({ tracer: env.tracer }),
    )
    await expect(breaker.run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    await expect(breaker.run(async () => 1)).rejects.toMatchObject({ name: 'BreakerOpenError' })
    const spans = env.spans()
    const ops = byName(spans, 'promisepilot.breaker')
    expect(ops.map((s) => s.attributes[P + 'breaker.state'])).toEqual(['closed', 'open'])
    expect(ops.map((s) => s.attributes[P + 'outcome'])).toEqual(['error', 'rejected'])
    expect(ops.every((s) => s.status.code == SpanStatusCode.ERROR)).toBe(true)
    expect(ops[1]!.events.map((e) => e.name)).toEqual(['exception'])
    expect(byName(spans, 'promisepilot.breaker attempt')).toHaveLength(1)
  })

  it('observeMemoized: one span per call with the cache result, no attempt spans', async () => {
    const users = observeMemoized(
      memoizeAsync(async (id: number) => `user ${id}`),
      otelObserver({ tracer: env.tracer }),
      { name: 'users cache' },
    )
    const value = await inParent(() => users(1))
    expect(value).toBe('user 1')
    let spans = env.spans()
    const [parent] = byName(spans, 'parent')
    const [miss] = byName(spans, 'users cache')
    expect(spans).toHaveLength(2)
    expect(parentOf(miss!)).toBe(idOf(parent!))
    expect(miss!.attributes).toMatchObject({
      [P + 'source']: 'cache',
      [P + 'cache.result']: 'miss',
      [P + 'outcome']: 'success',
    })
    expect(miss!.status.code).toBe(SpanStatusCode.UNSET)
    env.reset()
    expect(await users(1)).toBe('user 1')
    spans = env.spans()
    expect(spans).toHaveLength(1)
    expect(spans[0]!.attributes[P + 'cache.result']).toBe('hit')
  })

  it('createFetch: HTTP attributes, a retried 503, and the fetch running in the attempt span', async () => {
    const seen: (string | undefined)[] = []
    let n = 0
    const fetch = createFetch({
      onEvent: otelObserver({ tracer: env.tracer }),
      retry: { minDelay: 1, maxDelay: 1 },
      fetch: async () => {
        seen.push(trace.getActiveSpan()?.spanContext().spanId)
        return new Response('x', { status: ++n == 1 ? 503 : 200 })
      },
    })
    const res = await inParent(() => fetch('https://api.example.com/users'))
    expect(res.status).toBe(200)
    const spans = env.spans()
    const [parent] = byName(spans, 'parent')
    const [op] = byName(spans, 'promisepilot.fetch')
    const attempts = byName(spans, 'promisepilot.fetch attempt')
    expect(parentOf(op!)).toBe(idOf(parent!))
    expect(op!.attributes).toMatchObject({
      'http.request.method': 'GET',
      'server.address': 'api.example.com',
      'server.port': 443,
      [P + 'outcome']: 'success',
      [P + 'attempts']: 2,
    })
    expect(attempts).toHaveLength(2)
    expect(seen).toEqual(attempts.map(idOf))
    expect(attempts[0]!.attributes['error.type']).toBe('503')
    expect(attempts[0]!.status.code).toBe(SpanStatusCode.ERROR)
    expect(attempts[1]!.status.code).toBe(SpanStatusCode.UNSET)
  })
})
