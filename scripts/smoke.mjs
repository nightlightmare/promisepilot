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
  assert.equal(m.retryOn.status()({ status: 503 }), true)
  assert.equal(typeof m.retryable(async () => 1), 'function')
}
const checks = {
  '.': async (m) => {
    await checkRetry(m)
    await m.sleep(1)
    await assert.rejects(m.withTimeout(new Promise(() => {}), 1), m.TimeoutError)
    const { signal, dispose } = m.anySignal(AbortSignal.abort('r'))
    assert.equal(signal.reason, 'r')
    dispose()
  },
  './retry': checkRetry,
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
