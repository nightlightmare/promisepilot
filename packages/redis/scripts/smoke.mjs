// Runtime smoke test against the built `dist`, without a test framework or a server.
// Runs on every supported runtime (Node 20+, Bun, Deno): `node scripts/smoke.mjs`.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

// A client of each shape whose first EVALSHA fails with NOSCRIPT, then returns `reply`.
const fake = (methods, reply) => {
  const calls = []
  let loaded = false
  const client = {}
  for (const method of methods)
    client[method] = async (...args) => {
      calls.push(method)
      if (method.toLowerCase() === 'evalsha' && !loaded)
        throw new Error('NOSCRIPT No matching script.')
      loaded = true
      return reply
    }
  return { client, calls }
}

const check = async ({ redisStore }) => {
  assert.equal(typeof redisStore, 'function')
  const rule = { limit: 1, interval: 1000 }
  const shapes = [
    [['evalSha', 'eval'], 0, ['evalSha', 'eval', 'evalSha']],
    [['defineCommand', 'evalsha', 'eval'], 120, ['evalsha', 'eval', 'evalsha']],
    [['evalsha', 'eval'], '7', ['evalsha', 'eval', 'evalsha']],
  ]
  for (const [methods, reply, expected] of shapes) {
    const { client, calls } = fake(methods, reply)
    const store = redisStore(client)
    // oxlint-disable-next-line no-await-in-loop -- one shape at a time
    assert.equal(await store.take('k', rule), Number(reply))
    // oxlint-disable-next-line no-await-in-loop
    assert.equal(await store.take('k', rule), Number(reply))
    assert.deepEqual(calls, expected)
  }
  const down = new Error('down')
  await assert.rejects(
    redisStore({ evalsha: () => Promise.reject(down), eval: () => 0 }).take('k', rule),
    (error) => error === down,
  )
}

await check(await import('../dist/index.js'))
await check(require('../dist/index.cjs'))
console.log('smoke ok: @promisepilot/redis')
