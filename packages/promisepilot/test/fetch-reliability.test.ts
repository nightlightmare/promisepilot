import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { AbortError, RetryError, TimeoutError } from '../src/core/errors'
import { createFetch, type Fetch } from '../src/fetch/index'
import { createLimiter } from '../src/limiter/index'
import { createInstantClock, createTestClock, flush, settle } from './helpers/clock'

type Step = number | 'net' | 'timeout'

const STATUSES = [408, 425, 429, 500, 502, 503, 504]

/** A fake `fetch` following `steps`; `'timeout'` hangs until its signal aborts. */
const scripted = (steps: Step[]) => {
  const calls: AbortSignal[] = []
  const replies: { status: number; cancelled: boolean }[] = []
  const fetch: Fetch = (_, init = {}) => {
    const signal = init.signal!
    calls.push(signal)
    const step = steps[calls.length - 1] ?? 200
    return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      if (step == 'net') reject(new TypeError('fetch failed'))
      if (typeof step != 'number') return
      const state = { status: step, cancelled: false }
      replies.push(state)
      const body = new ReadableStream({
        cancel() {
          state.cancelled = true
        },
      })
      resolve(new Response(body, { status: step }))
    })
  }
  return { fetch, calls, replies }
}

/** What ADR 32 says a call settles with. */
const model = (steps: Step[], retries: number) => {
  for (let i = 0; ; i++) {
    const step = steps[i] ?? 200
    if (i < retries && (typeof step != 'number' || STATUSES.includes(step))) continue
    return { attempts: i + 1, step }
  }
}

interface NodeLikeProcess {
  on(event: 'unhandledRejection', fn: (reason: unknown) => void): void
  off(event: 'unhandledRejection', fn: (reason: unknown) => void): void
}

const proc = (globalThis as unknown as { process: NodeLikeProcess }).process

describe('createFetch: properties', () => {
  it('attempts at most retries + 1 times, cancels every retried body and settles as ADR 32', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.oneof(
            fc.constantFrom(200, 404, 408, 429, 500, 503),
            fc.constantFrom<Step>('net', 'timeout'),
          ),
          {
            maxLength: 5,
          },
        ),
        fc.constantFrom('GET', 'PUT', 'POST'),
        fc.integer({ min: 0, max: 4 }),
        async (steps, method, retries) => {
          const clock = createTestClock()
          const f = scripted(steps)
          const wrapped = createFetch({
            fetch: f.fetch,
            clock,
            timeout: 50,
            retry: { retries, minDelay: 10, jitter: 'none' },
          })
          const r = settle(wrapped('https://example.com/', { method }))
          await clock.runAll()
          await flush()
          const n = method == 'POST' ? 0 : retries
          const want = model(steps, n)
          expect(f.calls.length).toBe(want.attempts)
          expect(f.calls.length).toBeLessThanOrEqual(retries + 1)
          if (method == 'POST') expect(f.calls).toHaveLength(1)
          if (typeof want.step == 'number') {
            expect(r.state).toBe('fulfilled')
            expect((r.value as Response).status).toBe(want.step)
            expect(f.replies.map((x) => x.cancelled)).toEqual(
              f.replies.map((_, i) => i < f.replies.length - 1),
            )
          } else {
            expect(r.state).toBe('rejected')
            const error = n ? (r.error as RetryError).cause : r.error
            if (n) expect(r.error).toBeInstanceOf(RetryError)
            expect(error).toBeInstanceOf(want.step == 'net' ? TypeError : TimeoutError)
            expect(f.replies.every((x) => x.cancelled)).toBe(true)
          }
          expect(clock.timers).toBe(0)
        },
      ),
    )
  })
})

describe('createFetch: reliability', () => {
  it('leaves no listener on a long-lived signal after 10 000 calls', async () => {
    expect(AbortSignal.any).toBeTypeOf('function')
    const c = new AbortController()
    let balance = 0
    const add = c.signal.addEventListener.bind(c.signal)
    const remove = c.signal.removeEventListener.bind(c.signal)
    c.signal.addEventListener = (...args: Parameters<typeof add>) => {
      balance++
      add(...args)
    }
    c.signal.removeEventListener = (...args: Parameters<typeof add>) => {
      balance--
      remove(...args)
    }
    const clock = createInstantClock()
    const f = scripted([])
    const plain = createFetch({ fetch: f.fetch, timeout: 1000 })
    const limited = createFetch({
      fetch: f.fetch,
      clock,
      limiter: createLimiter({ concurrency: 4 }),
    })
    const joined = createFetch({ fetch: f.fetch, clock, dedupe: true })
    const all: Promise<Response>[] = []
    for (let i = 0; i < 10_000; i++) {
      const w = [plain, limited, joined][i % 3]!
      all.push(w(`https://example.com/${i % 7}`, { signal: c.signal }))
    }
    await Promise.all(all)
    expect(balance).toBe(0)
  }, 60_000)

  it('produces no unhandled rejections on any cancellation path', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    proc.on('unhandledRejection', onUnhandled)
    try {
      const clock = createTestClock()
      const handled: Promise<unknown>[] = []
      const call = (p: Promise<unknown>) => handled.push(p.catch((e: unknown) => e))
      const ctrls = Array.from({ length: 8 }, () => new AbortController())
      const signal = (i: number) => ctrls[i]!.signal
      const f = scripted(['timeout', 503, 'timeout', 'timeout', 'timeout', 'timeout', 'net', 503])
      const limiter = createLimiter({ concurrency: 1 })
      const make = (o = {}) => createFetch({ fetch: f.fetch, clock, timeout: 30, ...o })
      const wrapped = make({ retry: { minDelay: 10, jitter: 'none', totalTimeout: 1000 } })
      const queued = make({ limiter })
      const joined = make({ dedupe: true })
      call(wrapped('https://a.example/', { signal: signal(0) })) // aborted in flight
      call(wrapped('https://a.example/', { signal: signal(1) })) // aborted in backoff
      call(queued('https://a.example/', { signal: signal(2) })) // running in the limiter
      call(queued('https://a.example/', { signal: signal(3) })) // aborted in the queue
      call(joined('https://a.example/', { signal: signal(4) })) // a joined caller aborts
      call(joined('https://a.example/', { signal: signal(5) })) // the last joined caller aborts
      call(make()('https://a.example/', { signal: AbortSignal.abort() })) // aborted before
      call(joined('https://a.example/', { signal: AbortSignal.abort() }))
      call(make({ retry: { totalTimeout: 5 } })('https://a.example/')) // total timeout
      await flush()
      for (const i of [0, 1, 3, 4, 5]) ctrls[i]!.abort()
      await clock.runAll()
      await Promise.all(handled)
      await new Promise((res) => setTimeout(res, 10))
      expect(unhandled).toEqual([])
      expect(clock.timers).toBe(0)
      const results = await Promise.all(handled)
      expect(results.filter((r) => r instanceof AbortError).length).toBeGreaterThanOrEqual(6)
    } finally {
      proc.off('unhandledRejection', onUnhandled)
    }
  })
})
