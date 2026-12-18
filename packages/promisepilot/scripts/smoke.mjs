// Runtime smoke test against the built `dist`, without a test framework.
// Runs on every supported runtime (Node 20+, Bun, Deno): `node scripts/smoke.mjs`.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

// One check per subpath; keep in sync with `exports`.
const checkRetry = async (m) => {
  let n = 0
  const value = await m.retry(
    async ({ attempt }) => {
      n = attempt
      if (attempt < 2) throw new Error('flaky')
      return 'ok'
    },
    { minDelay: 1 },
  )
  assert.equal(value, 'ok')
  assert.equal(n, 2)
  await assert.rejects(
    m.retry(() => Promise.reject(new Error('x')), { retries: 0 }),
    m.RetryError,
  )
  const declined = new Error('not retryable')
  await assert.rejects(
    m.retry(() => Promise.reject(declined), { shouldRetry: () => false }),
    (error) => error === declined,
  )
  assert.equal(m.retryOn.status()({ status: 503 }), true)
  assert.equal(typeof m.retryable(async () => 1), 'function')
}
async function* countTo3() {
  yield* [1, 2, 3]
}
// With a token bucket of capacity 2 refilling every 20 ms, 2 tasks start at once; the third waits.
const burst = async (bucket) => {
  const begin = Date.now()
  const at = await Promise.all(Array.from({ length: 3 }, () => bucket.run(async () => Date.now())))
  assert.ok(at[1] - begin < 15, 'burst of capacity starts at once')
  assert.ok(at[2] - begin >= 15, 'the third start waits for a token')
}
const checkLimiter = async (m) => {
  const limiter = m.createLimiter({ concurrency: 2, rate: { limit: 5, interval: 50 } })
  let running = 0
  let max = 0
  const task = async (signal) => {
    assert.ok(signal instanceof AbortSignal)
    running += 1
    max = Math.max(max, running)
    await new Promise((resolve) => setTimeout(resolve, 1))
    running -= 1
    return 1
  }
  const values = await Promise.all(Array.from({ length: 6 }, () => limiter.run(task)))
  assert.deepEqual(values, [1, 1, 1, 1, 1, 1])
  assert.equal(max, 2)
  await limiter.onIdle()
  limiter.pause()
  const queued = limiter.run(task)
  limiter.clear()
  await assert.rejects(queued, m.QueueClearedError)
  await assert.rejects(limiter.run(task, { signal: AbortSignal.abort() }), m.AbortError)
  const double = limiter.wrap(async (n) => n * 2)
  limiter.resume()
  assert.equal(await double(2), 4)
  assert.deepEqual(await m.mapLimit(countTo3(), 2, async (n, i) => n + i), [1, 3, 5])
  // Every limiter gets its own bucket from one token-bucket spec.
  const rate = m.tokenBucket({ capacity: 2, refillPerSec: 50 })
  await Promise.all(
    [m.createLimiter({ rate }), m.createLimiter({ concurrency: 1, rate })].map(burst),
  )
  assert.throws(() => m.tokenBucket({ capacity: 0, refillPerSec: 1 }), RangeError)
  // Every key gets its own limiter and bucket; idle keys are dropped LRU over maxKeys.
  const keyed = m.createKeyedLimiter({ maxKeys: 2, rate })
  await Promise.all(['a', 'b'].map((key) => burst({ run: (fn) => keyed.run(key, fn) })))
  const c = keyed.get('c')
  assert.equal(keyed.get('c'), c)
  assert.equal(keyed.size, 2)
  keyed.get('c').pause()
  const cleared = keyed.run('c', task)
  keyed.delete('c')
  await assert.rejects(cleared, m.QueueClearedError)
  await assert.rejects(keyed.run('d', task, { signal: AbortSignal.abort() }), m.AbortError)
  assert.equal(keyed.size, 1)
  assert.throws(() => m.createKeyedLimiter({ maxKeys: 0 }), RangeError)
  // AIMD: +1 per full round of successes, halves once on a burst of 429s; each limiter has its own.
  const spec = m.aimd({ initial: 4 })
  const adaptive = m.createLimiter({ concurrency: spec })
  assert.equal(adaptive.concurrency, 4)
  await Promise.all(Array.from({ length: 4 }, () => adaptive.run(task)))
  assert.equal(adaptive.concurrency, 5)
  const tooMany = Object.assign(new Error('429'), { status: 429 })
  const overloaded = Array.from({ length: 5 }, () =>
    assert.rejects(
      adaptive.run(() => Promise.reject(tooMany)),
      (error) => error === tooMany,
    ),
  )
  await Promise.all(overloaded)
  assert.equal(adaptive.concurrency, 2)
  assert.equal(m.createLimiter({ concurrency: spec }).concurrency, 4)
  adaptive.setConcurrency(3)
  await assert.rejects(adaptive.run(() => Promise.reject(tooMany)))
  assert.equal(adaptive.concurrency, 3)
  assert.throws(() => m.aimd({ min: 0 }), RangeError)
}
const checkTiming = async (m) => {
  const search = m.debounceAsync(async (q, signal) => {
    assert.ok(signal instanceof AbortSignal)
    return q.toUpperCase()
  }, 5)
  assert.deepEqual(await Promise.all([search('a'), search('ab')]), ['AB', 'AB'])
  assert.equal(search.pending, false)
  const rejecting = m.debounceAsync(async (q) => q, 5, { superseded: 'reject' })
  const stale = assert.rejects(rejecting('a'), m.AbortError)
  assert.equal(await rejecting('b'), 'b')
  await stale
  const throttled = m.throttleAsync(async (n) => n, 5)
  assert.deepEqual(await Promise.all([throttled(1), throttled(2)]), [1, 2])
  const load = m.latest(
    (id, signal) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve(id), 5)
        signal.addEventListener('abort', () => {
          clearTimeout(t)
          reject(signal.reason)
        })
      }),
  )
  const first = assert.rejects(load(1), m.AbortError)
  assert.equal(await load(2), 2)
  await first
  let n = 0
  const once = m.dedupe(async () => ++n)
  assert.deepEqual(await Promise.all([once(), once()]), [1, 1])
}
const checkBreaker = async (m) => {
  const breaker = m.createBreaker({ failureThreshold: 2, resetTimeout: 20 })
  const states = []
  const off = breaker.subscribe((state) => states.push(state))
  const boom = () => Promise.reject(new Error('boom'))
  assert.equal(
    await breaker.run(async (signal) => {
      assert.ok(signal instanceof AbortSignal)
      return 'ok'
    }),
    'ok',
  )
  await assert.rejects(breaker.run(boom), /boom/)
  await assert.rejects(breaker.wrap(boom)(), /boom/)
  assert.equal(breaker.state, 'open')
  await assert.rejects(
    breaker.run(async () => 'never'),
    (error) => {
      assert.ok(error instanceof m.BreakerOpenError)
      assert.ok(error.retryAfter > 0 && error.retryAfter <= 20)
      return true
    },
  )
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(breaker.state, 'half-open')
  assert.equal(await breaker.run(async () => 'trial'), 'trial')
  assert.deepEqual(states, ['open', 'half-open', 'closed'])
  off()
  breaker.reset()
  assert.throws(() => m.createBreaker({ failureThreshold: 0 }), RangeError)
  assert.equal(typeof m.AbortError, 'function')
}
const checkBatch = async (m) => {
  const calls = []
  const load = m.batch(async (keys, signal) => {
    assert.ok(signal instanceof AbortSignal)
    calls.push(keys)
    return keys.map((k) => (k < 0 ? new Error('negative') : k * 2))
  })
  assert.deepEqual(await Promise.all([load(1), load(2), load(1)]), [2, 4, 2])
  assert.deepEqual(calls, [[1, 2]])
  await assert.rejects(load(-1), /negative/)
  await assert.rejects(load(3, { signal: AbortSignal.abort() }), m.AbortError)
  let mapCalls = 0
  const byMap = m.batch(
    async (keys) => {
      mapCalls++
      return new Map(keys.map((k) => [k, `${k}!`]))
    },
    { maxSize: 2 },
  )
  const both = Promise.all([byMap('a'), byMap('b')])
  assert.equal(mapCalls, 1) // a full batch dispatches at once
  assert.deepEqual(await both, ['a!', 'b!'])
  const c = new AbortController()
  const aborted = assert.rejects(load(4, { signal: c.signal }), m.AbortError)
  c.abort()
  await aborted
  const flushed = load(5)
  load.flush()
  assert.deepEqual(calls.at(-1), [5])
  assert.equal(await flushed, 10)
  assert.throws(() => m.batch(async () => [], { maxSize: 0 }), RangeError)
}
const checkHedge = async (m) => {
  // A slow primary is beaten by its hedge and aborted.
  let n = 0
  const aborted = []
  const slowFirst = (signal) =>
    new Promise((resolve) => {
      const i = n++
      const t = setTimeout(() => resolve(i), i ? 1 : 1000)
      signal.addEventListener('abort', () => {
        clearTimeout(t)
        aborted.push(i)
      })
    })
  assert.equal(await m.hedge(slowFirst, { delay: 5 }), 1)
  assert.deepEqual(aborted, [0])
  const primary = new Error('primary')
  await assert.rejects(
    m.hedge(() => Promise.reject(primary), { delay: 1 }),
    (error) => error === primary,
  )
  await assert.rejects(
    m.hedge(async () => 1, { delay: 1, signal: AbortSignal.abort() }),
    m.AbortError,
  )
  await assert.rejects(
    m.hedge(async () => 1, { delay: -1 }),
    RangeError,
  )
  const get = m.hedged(
    async (id, signal) => {
      assert.ok(signal instanceof AbortSignal)
      return id * 2
    },
    { delay: { percentile: 95, initial: 5 }, maxHedges: 2 },
  )
  assert.deepEqual(await Promise.all([get(1), get(2)]), [2, 4])
  assert.throws(() => m.hedged(async () => 1, { delay: 1, maxHedges: -1 }), RangeError)
}
const checkDistributed = async (m) => {
  // Two limiters (two "processes") share one store: 2 starts per 30 ms on a key between them.
  const store = m.memoryRateStore()
  const opts = { store, limit: 2, interval: 30 }
  const [a, b] = [m.createDistributedLimiter(opts), m.createDistributedLimiter(opts)]
  const begin = Date.now()
  const at = await Promise.all(
    [a, b, a].map((l) =>
      l.run('k', async (signal) => {
        assert.ok(signal instanceof AbortSignal)
        return Date.now() - begin
      }),
    ),
  )
  assert.ok(at[0] < 20 && at[1] < 20, 'two starts at once')
  assert.ok(at[2] >= 25, 'the third start waits for the window')
  assert.equal(await a.get('other').run(async () => 'ok'), 'ok')
  await assert.rejects(
    a.run('k', async () => 1, { signal: AbortSignal.abort() }),
    m.AbortError,
  )
  const down = new Error('down')
  const failing = { take: () => Promise.reject(down) }
  await assert.rejects(
    m.createDistributedLimiter({ store: failing, limit: 1, interval: 1 }).run('k', async () => 1),
    (error) => error === down,
  )
  const open = m.createDistributedLimiter({ store: failing, limit: 1, interval: 1, failOpen: true })
  assert.equal(await open.run('k', async () => 'open'), 'open')
  assert.throws(() => m.createDistributedLimiter({ store, limit: 0, interval: 1 }), RangeError)
}
const checkTesting = async (m) => {
  const clock = m.createManualClock({ now: 10 })
  const log = []
  clock.setTimeout(() => {
    log.push(clock.now())
    clock.setTimeout(() => log.push(clock.now()), 5)
  }, 10)
  clock.clearTimeout(clock.setTimeout(() => log.push('cleared'), 1))
  assert.equal(clock.timers, 1)
  await clock.advance(15)
  assert.deepEqual(log, [20, 25])
  assert.equal(clock.now(), 25)
  clock.setTimeout(() => log.push(clock.now()), 100)
  await clock.runAll()
  assert.deepEqual(log, [20, 25, 125])
  await assert.rejects(clock.advance(-1), RangeError)
}
const brokenObserver = () => {
  throw new Error('observer')
}
const checkObserve = async (m) => {
  // The primitives come from the root entry: `./observe` exports only the observers.
  const core = await import(new URL('../dist/index.js', import.meta.url).href)
  const events = []
  const onEvent = (e) => events.push(e)
  const kinds = () => events.map((e) => `${e.type}:${e.attributes['promisepilot.outcome'] ?? ''}`)
  const value = await m.observeRetry(onEvent, { name: 'smoke' })(
    async ({ attempt }) => {
      if (attempt < 2) throw new Error('flaky')
      return 'ok'
    },
    { minDelay: 2, jitter: 'none' },
  )
  assert.equal(value, 'ok')
  assert.deepEqual(kinds(), [
    'start:',
    'attempt:error',
    'wait:',
    'attempt:success',
    'finish:success',
  ])
  assert.equal(events[0].attributes['promisepilot.name'], 'smoke')
  assert.equal(events[2].attributes['promisepilot.wait.kind'], 'backoff')
  assert.equal(new Set(events.map((e) => e.id)).size, 1)
  events.length = 0
  assert.equal(await m.observeHedge(onEvent)(async () => 1, { delay: 5 }), 1)
  const limiter = m.observeLimiter(core.createLimiter({ concurrency: 1 }), onEvent)
  assert.equal(await limiter.wrap(async (x) => x + 1)(1), 2)
  assert.equal(limiter.size, 0)
  const keyed = m.observeKeyedLimiter(core.createKeyedLimiter(), onEvent, {
    keyAttribute: (k) => k,
  })
  assert.equal(await keyed.get('a').run(async () => 'k'), 'k')
  assert.equal(events.at(-1).attributes['promisepilot.key'], 'a')
  const breaker = m.observeBreaker(core.createBreaker({ failureThreshold: 1 }), {
    onEvent,
    around: (_info, fn) => fn(),
  })
  await assert.rejects(breaker.run(() => Promise.reject(new Error('down'))))
  await assert.rejects(
    breaker.run(async () => 1),
    core.BreakerOpenError,
  )
  assert.equal(breaker.state, 'open')
  assert.deepEqual(kinds().slice(-2), ['start:', 'finish:rejected'])
  // A throwing onEvent changes nothing.
  assert.equal(await m.observeLimiter(core.createLimiter(), brokenObserver).run(async () => 3), 3)
  // A memoized call: a miss, then a hit; members are the original's.
  const cache = await import(new URL('../dist/cache.js', import.meta.url).href)
  events.length = 0
  const get = m.observeMemoized(
    cache.memoizeAsync(async (id) => `user ${id}`),
    onEvent,
  )
  assert.equal(await get(1), 'user 1')
  assert.equal(await get(1, new AbortController().signal), 'user 1')
  assert.deepEqual(
    events.map((e) => e.attributes['promisepilot.cache.result'] ?? e.type),
    ['miss', 'finish', 'hit', 'finish'],
  )
  assert.equal(get.status(1), 'fresh')
  assert.equal(get.size, 1)
  get.clear()
  assert.equal(get.size, 0)
}
const checkFetch = async (m) => {
  // A fake `fetch`: no network on CI runners.
  const statuses = [503, 200, 503]
  const cancelled = []
  let calls = 0
  const fake = async (input, init) => {
    assert.ok(init.signal instanceof AbortSignal)
    calls += 1
    const status = statuses.shift() ?? 200
    const i = cancelled.push(false) - 1
    const body = new ReadableStream({
      start: (c) => c.enqueue(new TextEncoder().encode('x')),
      cancel: () => (cancelled[i] = true),
    })
    return new Response(body, { status })
  }
  const events = []
  const wrapped = m.createFetch({
    fetch: fake,
    retry: { minDelay: 20, jitter: 'none' }, // long enough for Date.now() to move: shorter waits are not reported
    onEvent: (e) => events.push(e),
  })
  const res = await wrapped('https://example.com/a?token=secret')
  assert.equal(res.status, 200)
  assert.deepEqual(cancelled, [true, false])
  assert.deepEqual(
    events.map((e) => e.type),
    ['start', 'attempt', 'wait', 'attempt', 'finish'],
  )
  assert.equal(events[0].attributes['server.address'], 'example.com')
  assert.ok(!JSON.stringify(events).includes('secret'))
  // A POST is sent once and resolves with its status.
  assert.equal((await wrapped(new Request('https://example.com/', { method: 'POST' }))).status, 503)
  assert.equal(calls, 3)
  const failing = m.createFetch({
    retry: { retries: 1, minDelay: 1 },
    fetch: async () => {
      throw new TypeError('fetch failed')
    },
  })
  await assert.rejects(failing('https://example.com/'), m.RetryError)
  await assert.rejects(
    wrapped('https://example.com/', { signal: AbortSignal.abort() }),
    m.AbortError,
  )
  const joined = m.createFetch({ fetch: async () => new Response('shared'), dedupe: true })
  const texts = await Promise.all(
    [joined('https://example.com/'), joined('https://example.com/')].map(async (p) =>
      (await p).text(),
    ),
  )
  assert.deepEqual(texts, ['shared', 'shared'])
  const slow = m.createFetch({
    fetch: (_, init) =>
      new Promise((resolve, reject) =>
        init.signal.addEventListener('abort', () => reject(init.signal.reason)),
      ),
    timeout: 5,
    retry: false,
  })
  await assert.rejects(slow('https://example.com/'), m.TimeoutError)
}
// Fresh, stale (served at once while one refresh runs) and expired, on a clock the check moves.
const checkCache = async (m) => {
  let now = 0
  const clock = { now: () => now, setTimeout: () => assert.fail('timer'), clearTimeout() {} }
  let n = 0
  const get = m.memoizeAsync(
    async (id, signal) => {
      assert.ok(signal instanceof AbortSignal)
      return `${id}${++n}`
    },
    { ttl: 10, staleWhileRevalidate: 10, clock },
  )
  assert.deepEqual(await Promise.all([get('a'), get('a')]), ['a1', 'a1'])
  assert.equal(get.status('a'), 'fresh')
  now = 15
  assert.equal(await get('a'), 'a1')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(await get('a'), 'a2')
  now = 50
  assert.equal(get.status('a'), undefined)
  assert.equal(await get('a', new AbortController().signal), 'a3')
  await assert.rejects(get('a', AbortSignal.abort()), m.AbortError)
  get.clear()
  assert.equal(get.size, 0)
}
const checks = {
  '.': async (m) => {
    await checkRetry(m)
    await checkLimiter(m)
    await checkTiming(m)
    await checkBreaker(m)
    await checkBatch(m)
    await checkHedge(m)
    await m.sleep(1)
    await assert.rejects(m.withTimeout(new Promise(() => {}), 1), m.TimeoutError)
    const { signal, dispose } = m.anySignal(AbortSignal.abort('r'))
    assert.equal(signal.reason, 'r')
    dispose()
  },
  './retry': checkRetry,
  './limiter': checkLimiter,
  './timing': checkTiming,
  './breaker': checkBreaker,
  './batch': checkBatch,
  './hedge': checkHedge,
  './distributed': checkDistributed,
  './testing': checkTesting,
  './observe': checkObserve,
  './fetch': checkFetch,
  './cache': checkCache,
}

for (const [subpath, target] of Object.entries(pkg.exports)) {
  if (subpath === './package.json') continue
  const check = checks[subpath]
  assert.ok(check, `no smoke check for "${subpath}"`)
  // oxlint-disable-next-line no-await-in-loop -- one subpath at a time
  await check(await import(new URL(`../${target.import.default}`, import.meta.url).href))
  // oxlint-disable-next-line no-await-in-loop -- one subpath at a time
  await check(require(`../${target.require.default}`))
}

console.log(`smoke ok: ${Object.keys(checks).join(', ')}`)
