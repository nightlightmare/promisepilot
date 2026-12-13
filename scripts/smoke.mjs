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
}
const checks = {
  '.': async (m) => {
    await checkRetry(m)
    await checkLimiter(m)
    await m.sleep(1)
    await assert.rejects(m.withTimeout(new Promise(() => {}), 1), m.TimeoutError)
    const { signal, dispose } = m.anySignal(AbortSignal.abort('r'))
    assert.equal(signal.reason, 'r')
    dispose()
  },
  './retry': checkRetry,
  './limiter': checkLimiter,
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
