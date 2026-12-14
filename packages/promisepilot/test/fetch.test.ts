import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { AbortError, RetryError, TimeoutError } from '../src/core/errors'
import * as sub from '../src/fetch/index'
import {
  createFetch,
  type Fetch,
  type FetchOptions,
  type RequestMeta,
  type Runner,
} from '../src/fetch/index'
import type { DistributedLimiter } from '../src/distributed/index'
import * as root from '../src/index'
import { createKeyedLimiter, createLimiter, type Limiter } from '../src/limiter/index'
import type { PilotEvent } from '../src/observe/index'
import type { RetryOptions } from '../src/retry/index'
import { createTestClock, flush, settle } from './helpers/clock'
import { deferred, type Deferred } from './helpers/deferred'

/** A response whose body records whether it was cancelled. */
const reply = (status: number, headers: HeadersInit = {}, text = `s${status}`) => {
  const state = { cancelled: false }
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(text))
      c.close()
    },
    cancel() {
      state.cancelled = true
    },
  })
  return Object.assign(new Response(body, { status, headers }), { state })
}
type Reply = ReturnType<typeof reply>

interface Call {
  input: RequestInfo | URL
  init: RequestInit
  signal: AbortSignal
  d: Deferred<Response>
}

/**
 * A fake `fetch` that records every call and rejects with the signal's reason when it aborts.
 * `script` steps settle calls at once: a status replies, `'net'` fails with a network `TypeError`,
 * `'hang'` leaves the call to the test.
 */
const fake = (...script: (number | 'net' | 'hang' | Response)[]) => {
  const calls: Call[] = []
  const replies: Reply[] = []
  const fetch: Fetch = (input, init = {}) => {
    const d = deferred<Response>()
    const signal = init.signal!
    signal.addEventListener('abort', () => d.reject(signal.reason), { once: true })
    calls.push({ input, init, signal, d })
    const step = script[calls.length - 1] ?? 200
    if (step == 'net') d.reject(new TypeError('fetch failed'))
    else if (typeof step == 'number') replies.push(reply(step))
    if (typeof step == 'number') d.resolve(replies.at(-1)!)
    else if (step instanceof Response) d.resolve(step)
    return d.promise
  }
  return { fetch, calls, replies }
}

// Retries with fixed 100 ms pauses.
const fixed = { minDelay: 100, jitter: 'none', factor: 1 } as const

const setup = (script: Parameters<typeof fake>, opts: Partial<FetchOptions> = {}) => {
  const clock = createTestClock()
  const f = fake(...script)
  const wrapped = createFetch({ fetch: f.fetch, clock, retry: { ...fixed }, ...opts })
  return { clock, ...f, wrapped }
}

const HREF = 'https://api.example.com/users?token=secret'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createFetch: pass-through', () => {
  it('passes input and init through, replacing only the signal', async () => {
    const { wrapped, calls } = setup([200])
    const init = { method: 'GET', headers: { a: '1' }, dispatcher: { x: 1 }, cache: 'no-store' }
    const res = await wrapped(HREF, init as RequestInit)
    expect(res.status).toBe(200)
    expect(calls[0]!.input).toBe(HREF)
    const { signal, ...rest } = calls[0]!.init
    expect(rest).toEqual(init)
    expect(signal).toBeInstanceOf(AbortSignal)
  })

  it('accepts a URL object and reads globalThis.fetch at every call', async () => {
    const a = fake(200)
    const b = fake(201)
    const wrapped = createFetch()
    vi.stubGlobal('fetch', a.fetch)
    expect((await wrapped(new URL(HREF))).status).toBe(200)
    vi.stubGlobal('fetch', b.fetch)
    expect((await wrapped(HREF)).status).toBe(201)
    expect(a.calls[0]!.input).toBeInstanceOf(URL)
  })

  it('rejects (does not throw) on an invalid URL', async () => {
    const { wrapped, calls } = setup([200])
    const p = wrapped('http://')
    expect(p).toBeInstanceOf(Promise)
    await expect(p).rejects.toThrow(TypeError)
    expect(calls).toHaveLength(0)
  })

  it('clones a Request input for every attempt and never consumes it', async () => {
    const { wrapped, calls, clock } = setup([503, 200], {
      retry: { ...fixed, methods: ['POST'] },
    })
    const req = new Request(HREF, { method: 'POST', body: 'payload' })
    const p = settle(wrapped(req))
    await clock.runAll()
    expect(p.state).toBe('fulfilled')
    expect(calls).toHaveLength(2)
    expect(calls[0]!.input).not.toBe(req)
    expect(calls[1]!.input).not.toBe(calls[0]!.input)
    expect(await (calls[1]!.input as Request).text()).toBe('payload')
    expect(req.bodyUsed).toBe(false)
  })

  it("honours a Request input's own signal", async () => {
    const { wrapped, calls } = setup(['hang'])
    const c = new AbortController()
    const p = settle(wrapped(new Request(HREF, { signal: c.signal })))
    await flush()
    c.abort()
    await flush()
    expect(p.error).toBeInstanceOf(AbortError)
    expect(calls[0]!.signal.aborted).toBe(true)
  })
})

describe('createFetch: what is retried', () => {
  it.each([408, 425, 429, 500, 502, 503, 504])('retries GET on %i', async (status) => {
    const { wrapped, calls, replies, clock } = setup([status, 200])
    const p = settle(wrapped(HREF))
    await clock.advance(99)
    expect(calls).toHaveLength(1)
    expect(replies[0]!.state.cancelled).toBe(true)
    await clock.advance(1)
    expect(calls).toHaveLength(2)
    expect((p.value as Response).status).toBe(200)
  })

  it.each([200, 204, 301, 400, 401, 404, 501])('resolves on %i without retrying', async (s) => {
    const f = fake(s == 204 ? new Response(null, { status: 204 }) : s)
    const res = await createFetch({ fetch: f.fetch })(HREF)
    expect(res.status).toBe(s)
    expect(f.calls).toHaveLength(1)
  })

  it.each(['GET', 'HEAD', 'OPTIONS', 'TRACE', 'PUT', 'DELETE', 'put'])(
    'retries the idempotent method %s',
    async (method) => {
      const { wrapped, calls, clock } = setup([503, 200])
      const p = settle(wrapped(HREF, { method }))
      await clock.runAll()
      expect(calls).toHaveLength(2)
      expect((p.value as Response).status).toBe(200)
    },
  )

  it.each(['POST', 'PATCH'])('sends %s once, whatever happens', async (method) => {
    const { wrapped, calls, replies, clock } = setup([503, 200])
    const res = await wrapped(HREF, { method })
    expect(res.status).toBe(503)
    expect(calls).toHaveLength(1)
    expect(replies[0]!.state.cancelled).toBe(false)
    const net = setup(['net'])
    const p = settle(net.wrapped(HREF, { method }))
    await net.clock.runAll()
    expect(p.error).toBeInstanceOf(TypeError)
    expect(clock.timers).toBe(0)
  })

  it('retries the methods and statuses given', async () => {
    const { wrapped, calls, clock } = setup([404, 503, 200], {
      retry: { ...fixed, methods: ['POST'], statuses: [404] },
    })
    const p = settle(wrapped(HREF, { method: 'POST' }))
    await clock.runAll()
    expect(calls).toHaveLength(2)
    expect((p.value as Response).status).toBe(503)
    const get = setup([503], { retry: { ...fixed, methods: ['POST'] } })
    expect((await get.wrapped(HREF)).status).toBe(503)
  })

  it('retries network errors and rejects with RetryError when they run out', async () => {
    const { wrapped, calls, clock } = setup(['net', 'net', 'net'])
    const p = settle(wrapped(HREF))
    await clock.runAll()
    expect(calls).toHaveLength(3)
    expect(p.error).toBeInstanceOf(RetryError)
    expect((p.error as RetryError).cause).toBeInstanceOf(TypeError)
    expect((p.error as RetryError).attempts).toHaveLength(3)
  })

  it('rejects with other errors as they are', async () => {
    const boom = new Error('boom')
    const clock = createTestClock()
    let n = 0
    const wrapped = createFetch({
      clock,
      fetch: async () => {
        n++
        throw boom
      },
    })
    await expect(wrapped(HREF)).rejects.toBe(boom)
    expect(n).toBe(1)
  })

  it('resolves with the last response when retries run out on a status', async () => {
    const { wrapped, calls, replies, clock } = setup([500, 503, 429])
    const p = settle(wrapped(HREF))
    await clock.runAll()
    expect(calls).toHaveLength(3)
    expect(p.value).toBe(replies[2])
    expect(replies.map((r) => r.state.cancelled)).toEqual([true, true, false])
    expect(await (p.value as Response).text()).toBe('s429')
  })

  it('rejects with RetryError when the last attempt fails with an error after a status', async () => {
    const { wrapped, replies, clock } = setup([503, 'net'], { retry: { ...fixed, retries: 1 } })
    const p = settle(wrapped(HREF))
    await clock.runAll()
    expect(p.error).toBeInstanceOf(RetryError)
    expect(replies[0]!.state.cancelled).toBe(true)
  })

  it('defaults to 2 retries with backoff', async () => {
    const clock = createTestClock()
    const f = fake(503, 503, 503, 503)
    const p = settle(createFetch({ fetch: f.fetch, clock })(HREF))
    await clock.runAll()
    expect(f.calls).toHaveLength(3)
    expect((p.value as Response).status).toBe(503)
  })

  it('honours Retry-After in seconds', async () => {
    const r = reply(503, { 'retry-after': '3' })
    const { wrapped, calls, clock } = setup([r, 200])
    const p = settle(wrapped(HREF))
    await clock.advance(2999)
    expect(calls).toHaveLength(1)
    expect(r.state.cancelled).toBe(true)
    await clock.advance(1)
    expect(calls).toHaveLength(2)
    expect((p.value as Response).status).toBe(200)
  })

  it('honours Retry-After as an HTTP date', async () => {
    const start = Date.UTC(2026, 11, 14, 12)
    const clock = createTestClock(start)
    const f = fake(reply(429, { 'retry-after': new Date(start + 5000).toUTCString() }), 200)
    const p = settle(createFetch({ fetch: f.fetch, clock })(HREF))
    await clock.advance(4999)
    expect(f.calls).toHaveLength(1)
    await clock.advance(1)
    expect(f.calls).toHaveLength(2)
    expect((p.value as Response).status).toBe(200)
  })

  it('makes one attempt with retry: false', async () => {
    const { wrapped, calls } = setup([503, 200], { retry: false })
    expect((await wrapped(HREF)).status).toBe(503)
    expect(calls).toHaveLength(1)
    const net = setup(['net'], { retry: false })
    await expect(net.wrapped(HREF)).rejects.toThrow(TypeError)
  })

  it('lets a custom shouldRetry decide on every response that is not ok and every error', async () => {
    const seen: unknown[] = []
    const shouldRetry = vi.fn<(e: unknown) => boolean>((e) => {
      seen.push(e)
      return (e as Response).status == 404
    })
    const { wrapped, calls, replies, clock } = setup([404, 418, 200], {
      retry: { ...fixed, shouldRetry },
    })
    const p = settle(wrapped(HREF))
    await clock.runAll()
    expect(calls).toHaveLength(2)
    expect(p.value).toBe(replies[1])
    expect(seen).toEqual([replies[0], replies[1]])
    expect(replies.map((r) => r.state.cancelled)).toEqual([true, false])
    // An ok response never reaches it, and a POST is still sent once.
    const ok = setup([200], { retry: { shouldRetry } })
    await ok.wrapped(HREF)
    const post = setup([404, 200], { retry: { ...fixed, shouldRetry } })
    expect((await post.wrapped(HREF, { method: 'POST' })).status).toBe(404)
    expect(shouldRetry).toHaveBeenCalledTimes(2)
  })

  it('sends a stream body once', async () => {
    const { wrapped, calls } = setup([503, 200], { retry: { ...fixed, methods: ['PUT', 'POST'] } })
    const body = new ReadableStream()
    const res = await wrapped(HREF, { method: 'PUT', body, duplex: 'half' } as RequestInit)
    expect(res.status).toBe(503)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.init.body).toBe(body)
  })

  it('sends a re-readable body again', async () => {
    const { wrapped, calls, clock } = setup([503, 200])
    const p = settle(wrapped(HREF, { method: 'PUT', body: 'x' }))
    await clock.runAll()
    expect(p.state).toBe('fulfilled')
    expect(calls.map((c) => c.init.body)).toEqual(['x', 'x'])
  })

  it('calls the onRetry option and cancels the body after it', async () => {
    const onRetry = vi.fn<(e: unknown) => void>((e) => {
      expect((e as Reply).state.cancelled).toBe(false)
    })
    const { wrapped, clock } = setup([503, 200], { retry: { ...fixed, onRetry } })
    const p = settle(wrapped(HREF))
    await clock.runAll()
    expect(onRetry).toHaveBeenCalledOnce()
    expect(p.state).toBe('fulfilled')
  })

  it('ignores a body that cannot be cancelled', async () => {
    const r = reply(503)
    r.body!.getReader()
    const { wrapped, clock } = setup([r, 200])
    const p = settle(wrapped(HREF))
    await clock.runAll()
    await flush()
    expect(p.state).toBe('fulfilled')
  })
})

describe('createFetch: time limits', () => {
  it('limits every attempt with timeout, until the headers', async () => {
    const { wrapped, calls, clock } = setup(['hang', 'hang', 'hang'], { timeout: 1000 })
    const p = settle(wrapped(HREF))
    await clock.advance(999)
    expect(calls).toHaveLength(1)
    await clock.advance(1)
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(calls[0]!.signal.reason).toBeInstanceOf(TimeoutError)
    await clock.runAll()
    expect(calls).toHaveLength(3)
    expect((p.error as RetryError).cause).toBeInstanceOf(TimeoutError)
  })

  it('rejects a single attempt with TimeoutError', async () => {
    const { wrapped, clock } = setup(['hang'], { timeout: 50 })
    const p = settle(wrapped(HREF, { method: 'POST' }))
    await clock.advance(50)
    expect(p.error).toBeInstanceOf(TimeoutError)
  })

  it('does not cover the body, and clears its timer at the headers', async () => {
    const { wrapped, calls, clock } = setup([200], { timeout: 50 })
    await wrapped(HREF)
    expect(clock.timers).toBe(0)
    await clock.advance(100)
    expect(calls[0]!.signal.aborted).toBe(false)
  })

  it('bounds the whole call with totalTimeout', async () => {
    const { wrapped, calls, replies, clock } = setup([503, 'hang'], {
      retry: { ...fixed, totalTimeout: 150 },
    })
    const p = settle(wrapped(HREF))
    await clock.advance(150)
    expect(p.error).toBeInstanceOf(TimeoutError)
    expect(calls[1]!.signal.aborted).toBe(true)
    expect(replies[0]!.state.cancelled).toBe(true)
    expect(clock.timers).toBe(0)
  })
})

describe('createFetch: caller signal', () => {
  it('rejects at once with an aborted signal', async () => {
    const { wrapped, calls } = setup([200])
    await expect(wrapped(HREF, { signal: AbortSignal.abort('r') })).rejects.toBeInstanceOf(
      AbortError,
    )
    expect(calls).toHaveLength(0)
  })

  it('aborts a running attempt', async () => {
    const { wrapped, calls, clock } = setup(['hang'])
    const c = new AbortController()
    const p = settle(wrapped(HREF, { signal: c.signal }))
    await flush()
    c.abort('stop')
    await flush()
    expect(p.error).toBeInstanceOf(AbortError)
    expect((p.error as AbortError).cause).toBe('stop')
    expect(calls[0]!.signal.reason).toBe('stop')
    expect(clock.timers).toBe(0)
  })

  it('aborts the backoff pause and cancels the discarded body', async () => {
    const { wrapped, calls, replies, clock } = setup([503, 200])
    const c = new AbortController()
    const p = settle(wrapped(HREF, { signal: c.signal }))
    await clock.advance(50)
    c.abort()
    await flush()
    expect(p.error).toBeInstanceOf(AbortError)
    expect(replies[0]!.state.cancelled).toBe(true)
    expect(calls).toHaveLength(1)
    expect(clock.timers).toBe(0)
  })

  it('cancels a thrown response when the caller aborts while shouldRetry runs', async () => {
    const decide = deferred<boolean>()
    const { wrapped, replies } = setup([503], {
      retry: { ...fixed, shouldRetry: () => decide.promise },
    })
    const c = new AbortController()
    const p = settle(wrapped(HREF, { signal: c.signal }))
    await flush()
    c.abort()
    await flush()
    expect(p.error).toBeInstanceOf(AbortError)
    expect(replies[0]!.state.cancelled).toBe(true)
    decide.resolve(true)
  })

  it('still aborts the body after the call resolved; nothing of ours does', async () => {
    const { wrapped, calls, clock } = setup(['hang'], { timeout: 100 })
    const c = new AbortController()
    const p = settle(wrapped(HREF, { signal: c.signal }))
    await flush()
    calls[0]!.d.resolve(new Response('body'))
    await flush()
    expect(p.state).toBe('fulfilled')
    await clock.advance(1000)
    expect(calls[0]!.signal.aborted).toBe(false)
    c.abort()
    expect(calls[0]!.signal.aborted).toBe(true)
  })

  it('aborts a call waiting in the limiter queue', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const { wrapped, calls } = setup(['hang', 200], { limiter })
    const first = settle(wrapped(HREF))
    const c = new AbortController()
    const second = settle(wrapped(HREF, { signal: c.signal }))
    await flush()
    c.abort()
    await flush()
    expect(second.error).toBeInstanceOf(AbortError)
    expect(calls).toHaveLength(1)
    calls[0]!.d.resolve(new Response())
    await flush()
    expect(first.state).toBe('fulfilled')
    expect(limiter.size).toBe(0)
  })
})

describe('createFetch: limiter', () => {
  it('runs every attempt through the limiter and holds no slot during backoff', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    const run = vi.spyOn(limiter, 'run')
    const { wrapped, calls, clock } = setup([503, 'hang', 200], { limiter })
    const a = settle(wrapped(HREF))
    const b = settle(wrapped(HREF))
    await flush()
    // a's first attempt failed; b runs during a's pause.
    expect(calls).toHaveLength(2)
    expect(limiter.pending).toBe(1)
    await clock.advance(100)
    expect(calls).toHaveLength(2)
    expect(limiter.size).toBe(1)
    calls[1]!.d.resolve(new Response('b'))
    await flush()
    expect(calls).toHaveLength(3)
    expect(run).toHaveBeenCalledTimes(3)
    await flush()
    expect(a.state).toBe('fulfilled')
    expect(b.state).toBe('fulfilled')
  })

  it('picks a runner per request with a selector', async () => {
    const keyed = createKeyedLimiter<string>({ concurrency: 1 })
    const metas: RequestMeta[] = []
    const limiter = (meta: RequestMeta) => {
      metas.push(meta)
      return meta.url.host == 'free.example.com' ? undefined : keyed.get(meta.url.host)
    }
    const { wrapped, calls } = setup(['hang', 'hang', 200], { limiter })
    void wrapped(HREF, { method: 'put', headers: { x: '1' } }).catch(() => {})
    void wrapped('https://api.example.com/b').catch(() => {})
    void wrapped('https://free.example.com/c')
    await flush()
    expect(calls).toHaveLength(2)
    expect(metas[0]!.method).toBe('PUT')
    expect(metas[0]!.url.href).toBe(HREF)
    expect(metas[0]!.headers.get('x')).toBe('1')
    calls[0]!.d.resolve(new Response())
    await flush()
    expect(calls).toHaveLength(3)
  })
})

describe('createFetch: dedupe', () => {
  it('joins concurrent identical GETs; every caller gets its own response', async () => {
    const { wrapped, calls } = setup(['hang'], { dedupe: true })
    const ps = [wrapped(HREF), wrapped(HREF), wrapped(HREF, { method: 'get' })]
    await flush()
    expect(calls).toHaveLength(1)
    calls[0]!.d.resolve(new Response('shared'))
    const all = await Promise.all(ps)
    expect(new Set(all).size).toBe(3)
    expect(await Promise.all(all.map((r) => r.text()))).toEqual(['shared', 'shared', 'shared'])
  })

  it('caches nothing after the call settled', async () => {
    const { wrapped, calls } = setup([200, 200], { dedupe: true })
    await wrapped(HREF)
    await wrapped(HREF)
    expect(calls).toHaveLength(2)
  })

  it('does not join different headers, methods, bodies or URLs', async () => {
    const { wrapped, calls } = setup(['hang', 'hang', 'hang', 'hang', 'hang', 'hang'], {
      dedupe: true,
      retry: false,
    })
    const ps = [
      wrapped(HREF, { headers: { authorization: 'a' } }),
      wrapped(HREF, { headers: { authorization: 'b' } }),
      wrapped(HREF, { method: 'HEAD' }),
      wrapped(HREF, { method: 'PUT' }),
      wrapped(HREF + '&x'),
      wrapped(new Request(HREF, { method: 'POST', body: 'x' })),
    ]
    await flush()
    expect(calls).toHaveLength(6)
    for (const c of calls) c.d.resolve(new Response())
    await Promise.all(ps)
  })

  it('joins by a custom key, with sorted headers by default', async () => {
    const { wrapped, calls } = setup(['hang'], { dedupe: { key: (r) => r.url.pathname } })
    const a = wrapped(HREF, { headers: { a: '1' } })
    const b = wrapped('https://other.example.com/users')
    await flush()
    expect(calls).toHaveLength(1)
    calls[0]!.d.resolve(new Response('x'))
    expect((await a).status).toBe((await b).status)
    const sorted = setup(['hang'], { dedupe: true })
    const c = sorted.wrapped(HREF, { headers: { a: '1', b: '2' } })
    const d = sorted.wrapped(HREF, { headers: { B: '2', a: '1' } })
    await flush()
    expect(sorted.calls).toHaveLength(1)
    sorted.calls[0]!.d.resolve(new Response())
    await Promise.all([c, d])
  })

  it('rejects every caller with the shared error', async () => {
    const { wrapped, calls } = setup(['hang'], { dedupe: true, retry: false })
    const ps = [settle(wrapped(HREF)), settle(wrapped(HREF))]
    await flush()
    calls[0]!.d.reject(new TypeError('fetch failed'))
    await flush()
    expect(ps.map((p) => p.error)).toEqual([expect.any(TypeError), expect.any(TypeError)])
  })

  it('rejects only the caller that aborts; the shared call aborts with the last one', async () => {
    const { wrapped, calls } = setup(['hang', 200], { dedupe: true })
    const ca = new AbortController()
    const cb = new AbortController()
    const a = settle(wrapped(HREF, { signal: ca.signal }))
    const b = settle(wrapped(HREF, { signal: cb.signal }))
    await flush()
    ca.abort()
    await flush()
    expect(a.error).toBeInstanceOf(AbortError)
    expect(b.state).toBe('pending')
    expect(calls[0]!.signal.aborted).toBe(false)
    cb.abort('last')
    await flush()
    expect(b.error).toBeInstanceOf(AbortError)
    expect(calls[0]!.signal.aborted).toBe(true)
    // A new caller starts a new call instead of joining the aborted one.
    expect((await wrapped(HREF)).status).toBe(200)
    expect(calls).toHaveLength(2)
  })

  it('rejects at once with an aborted signal and starts nothing', async () => {
    const { wrapped, calls } = setup([200], { dedupe: true })
    await expect(wrapped(HREF, { signal: AbortSignal.abort() })).rejects.toBeInstanceOf(AbortError)
    expect(calls).toHaveLength(0)
  })

  it('cancels the body of a shared response nobody is left to read', async () => {
    // The last caller aborts after the shared call resolved, before its response is handed out.
    const c = new AbortController()
    const r = reply(200)
    const wrapped = createFetch({
      dedupe: true,
      fetch: fake(r).fetch,
      onEvent: (e) => {
        if (e.type == 'finish') c.abort()
      },
    })
    const p = settle(wrapped(HREF, { signal: c.signal }))
    await flush()
    expect(p.error).toBeInstanceOf(AbortError)
    expect(r.state.cancelled).toBe(true)
  })
})

/** Runs a GET on the manual clock to the end, recording its events. */
const runRecorded = async (script: Parameters<typeof fake>, opts: Partial<FetchOptions> = {}) => {
  const events: PilotEvent[] = []
  const { wrapped, clock, ...rest } = setup(script, {
    onEvent: (e) => events.push(e),
    name: 'api',
    ...opts,
  })
  const p = settle(wrapped(HREF, { method: 'get' }))
  await clock.runAll()
  return { events, p, clock, ...rest }
}

describe('createFetch: events', () => {
  it('emits a fetch operation with HTTP attributes and never the full URL', async () => {
    const { events } = await runRecorded([503, 200])
    expect(events.map((e) => e.type)).toEqual(['start', 'attempt', 'wait', 'attempt', 'finish'])
    expect(new Set(events.map((e) => e.id)).size).toBe(1)
    expect(events[0]!.attributes).toEqual({
      'promisepilot.source': 'fetch',
      'promisepilot.name': 'api',
      'http.request.method': 'GET',
      'server.address': 'api.example.com',
      'server.port': 443,
    })
    expect(events[1]!.attributes).toMatchObject({
      'promisepilot.attempt': 1,
      'promisepilot.outcome': 'error',
      'error.type': '503',
      'http.response.status_code': 503,
    })
    expect(events[2]!.attributes).toMatchObject({
      'promisepilot.wait.kind': 'backoff',
      'promisepilot.duration_ms': 100,
    })
    expect(events[3]!.attributes).toMatchObject({
      'promisepilot.attempt': 2,
      'promisepilot.outcome': 'success',
      'http.response.status_code': 200,
    })
    expect(events[4]!.attributes).toMatchObject({
      'promisepilot.attempts': 2,
      'promisepilot.outcome': 'success',
      'http.response.status_code': 200,
    })
    expect(JSON.stringify(events)).not.toContain('token')
    expect(JSON.stringify(events)).not.toContain('/users')
  })

  it('reports the default port of http and an explicit one', async () => {
    const events: PilotEvent[] = []
    const f = fake(200, 200)
    const wrapped = createFetch({ fetch: f.fetch, onEvent: { onEvent: (e) => events.push(e) } })
    await wrapped('http://a.example/')
    await wrapped('http://a.example:8080/')
    expect(events.filter((e) => e.type == 'start').map((e) => e.attributes['server.port'])).toEqual(
      [80, 8080],
    )
  })

  it('reports a queue wait, a failed finish and around', async () => {
    const limiter = createLimiter({ concurrency: 1 })
    let wrappedAttempts = 0
    const around = <T>(_: unknown, fn: () => T): T => {
      wrappedAttempts++
      return fn()
    }
    const events: PilotEvent[] = []
    const clock = createTestClock()
    const f = fake('hang', 'net')
    const wrapped = createFetch({
      fetch: f.fetch,
      clock,
      limiter,
      retry: false,
      onEvent: { onEvent: (e) => events.push(e), around },
    })
    const a = settle(wrapped(HREF))
    const b = settle(wrapped(HREF))
    await clock.advance(30)
    f.calls[0]!.d.resolve(new Response())
    await clock.advance(0)
    await flush()
    expect(a.state).toBe('fulfilled')
    expect(b.error).toBeInstanceOf(TypeError)
    const second = events.filter((e) => e.id == events.at(-1)!.id)
    expect(second.map((e) => e.type)).toEqual(['start', 'wait', 'attempt', 'finish'])
    expect(second[1]!.attributes).toMatchObject({
      'promisepilot.wait.kind': 'queue',
      'promisepilot.duration_ms': 30,
    })
    expect(second[3]!.attributes).toMatchObject({
      'promisepilot.outcome': 'error',
      'error.type': 'TypeError',
    })
    expect(second[3]!.attributes).not.toHaveProperty('http.response.status_code')
    expect(wrappedAttempts).toBe(2)
  })

  it('ends an attempt cut by attemptTimeout at the retry', async () => {
    const { events, p } = await runRecorded(['hang', 200], {
      retry: { ...fixed, attemptTimeout: 10, retries: 1 },
    })
    expect(p.state).toBe('fulfilled')
    expect(events.map((e) => e.type)).toEqual(['start', 'attempt', 'wait', 'attempt', 'finish'])
    expect(events[1]!.attributes['promisepilot.outcome']).toBe('timeout')
  })

  it('emits one operation for joined callers', async () => {
    const events: PilotEvent[] = []
    const f = fake(200)
    const wrapped = createFetch({ fetch: f.fetch, dedupe: true, onEvent: (e) => events.push(e) })
    await Promise.all([wrapped(HREF), wrapped(HREF)])
    expect(events.filter((e) => e.type == 'start')).toHaveLength(1)
  })
})

describe('createFetch: entry point and types', () => {
  it('is exported from promisepilot/fetch only', () => {
    expect(new Set(Object.keys(sub))).toEqual(
      new Set(['AbortError', 'RetryError', 'TimeoutError', 'createFetch']),
    )
    expect('createFetch' in root).toBe(false)
  })

  it('has the types of the spec', () => {
    expectTypeOf(createFetch()).toExtend<typeof fetch>()
    expectTypeOf(createFetch).parameter(0).toEqualTypeOf<FetchOptions | undefined>()
    expectTypeOf<FetchOptions['fetch']>().toEqualTypeOf<Fetch | undefined>()
    expectTypeOf<typeof fetch>().toExtend<Fetch>()
    expectTypeOf<RequestMeta>().toEqualTypeOf<{ method: string; url: URL; headers: Headers }>()
    const opts: Omit<RetryOptions, 'signal'> = { retries: 1, totalTimeout: 5, jitter: 'none' }
    expectTypeOf({ ...opts, methods: ['POST'], statuses: [404] }).toExtend<FetchOptions['retry']>()
    expectTypeOf<false>().toExtend<FetchOptions['retry']>()
    expectTypeOf<{ signal: AbortSignal }>().not.toExtend<FetchOptions['retry']>()
    expectTypeOf<Limiter>().toExtend<Runner>()
    expectTypeOf<ReturnType<ReturnType<typeof createKeyedLimiter<string>>['get']>>().toExtend<
      FetchOptions['limiter']
    >()
    expectTypeOf<ReturnType<DistributedLimiter['get']>>().toExtend<FetchOptions['limiter']>()
    expectTypeOf<(m: RequestMeta) => Runner | undefined>().toExtend<FetchOptions['limiter']>()
    expectTypeOf<{ key: (m: RequestMeta) => string }>().toExtend<FetchOptions['dedupe']>()
  })
})
