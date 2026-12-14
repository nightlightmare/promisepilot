import { createDistributedLimiter } from 'promisepilot/distributed'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { rateStoreContract } from '../../../promisepilot/test/helpers/rate-store-contract'
import { redisStore } from '../../src/index'
import { servers, type Connection } from './servers'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

let seq = 0
const fresh = (name: string) => `it:${name}:${Date.now().toString(36)}:${++seq}`

const list = servers()

// Without servers the suite has nothing to run; this keeps the file valid.
it.runIf(list.length === 0)('needs REDIS_URL, VALKEY_URL or SRH_URL + SRH_TOKEN to run', () => {
  expect(list).toEqual([])
})

describe.each(list)('$name', (server) => {
  const open: Connection[] = []
  const connect = async () => {
    const connection = await server.connect()
    open.push(connection)
    return connection
  }
  let main: Connection
  beforeAll(async () => {
    main = await connect()
  })
  afterAll(async () => {
    await Promise.all(open.map((c) => c.close()))
  })

  rateStoreContract(server.name, () => ({ store: redisStore(main.client), sleep }))

  it('loads the script with EVAL after SCRIPT FLUSH', async () => {
    await main.flush()
    const store = redisStore(main.client)
    const key = fresh('flush')
    expect(await store.take(key, { limit: 1, interval: 1000 })).toBe(0)
    expect(await store.take(key, { limit: 1, interval: 1000 })).toBeGreaterThan(0)
  })

  it('keeps one sorted set per key with unique members and a PEXPIRE of interval', async () => {
    const store = redisStore(main.client)
    const key = fresh('log')
    const rule = { limit: 50, interval: 5000 }
    const waits = await Promise.all(Array.from({ length: 60 }, () => store.take(key, rule)))
    expect(waits.filter((w) => w === 0)).toHaveLength(50)
    const log = await main.log(key)
    expect(log).toHaveLength(50)
    expect(new Set(log.map(([member]) => member)).size).toBe(50)
    // Scores are the server time in µs, close to this machine's clock.
    for (const [, score] of log) expect(Math.abs(score / 1000 - Date.now())).toBeLessThan(60_000)
    const ttl = await main.pttl(key)
    expect(ttl).toBeGreaterThan(4000)
    expect(ttl).toBeLessThanOrEqual(5000)
  })

  it('waits for the start `limit` places from the newest when the limit was lowered', async () => {
    const store = redisStore(main.client)
    const key = fresh('lowered')
    for (let i = 0; i < 4; i++) {
      // oxlint-disable-next-line no-await-in-loop -- starts 100 ms apart
      expect(await store.take(key, { limit: 4, interval: 2000 })).toBe(0)
      // oxlint-disable-next-line no-await-in-loop
      await sleep(100)
    }
    // t = 400: with limit 2, the start at t = 200 must expire (as in memoryRateStore).
    const wait = await store.take(key, { limit: 2, interval: 2000 })
    expect(wait).toBeGreaterThan(1600)
    expect(wait).toBeLessThanOrEqual(1800)
  })

  it('works through createDistributedLimiter with a hash-tagged prefix', async () => {
    const limiter = createDistributedLimiter({
      store: redisStore(main.client),
      prefix: `{${fresh('tag')}}:`,
      limit: 2,
      interval: 300,
    })
    const begin = Date.now()
    const starts = await Promise.all(
      [1, 2, 3, 4, 5].map(() => limiter.run('k', async () => Date.now() - begin)),
    )
    expect(starts.filter((t) => t < 250)).toHaveLength(2)
    expect(Math.max(...starts)).toBeGreaterThanOrEqual(550)
  })

  it('never holds more than `limit` starts in any `interval` with many clients on one key', async () => {
    const clients = await Promise.all(Array.from({ length: 6 }, connect))
    const key = fresh('concurrency')
    const rule = { limit: 5, interval: 250 }
    const until = Date.now() + 1500
    let taken = 0
    // Poll the log well within `interval`: every start stays in it for at least `interval` ms.
    const seen = new Map<string, number>()
    const polling = { on: true }
    const poll = (async () => {
      while (polling.on) {
        // oxlint-disable-next-line no-await-in-loop -- one poll at a time
        for (const [member, score] of await main.log(key)) seen.set(member, score)
        // oxlint-disable-next-line no-await-in-loop
        await sleep(25)
      }
    })()
    await Promise.all(
      clients.flatMap(({ client }) => {
        const store = redisStore(client)
        // Four callers per client, each taking as fast as it can, and sleeping the waits.
        return [1, 2, 3, 4].map(async () => {
          while (Date.now() < until) {
            // oxlint-disable-next-line no-await-in-loop -- one take at a time per caller
            const wait = await store.take(key, rule)
            if (wait === 0) taken++
            // oxlint-disable-next-line no-await-in-loop
            else await sleep(Math.min(wait, 20))
          }
        })
      }),
    )
    await sleep(50)
    polling.on = false
    await poll
    for (const [member, score] of await main.log(key)) seen.set(member, score)
    // oxlint-disable-next-line unicorn/no-array-sort -- a fresh array
    const times = [...seen.values()].sort((a, b) => a - b)
    // Every recorded start was seen, and about 1500 / 250 × 5 starts happened.
    expect(times).toHaveLength(taken)
    expect(taken).toBeGreaterThanOrEqual(25)
    // In µs: start i and start i + limit are at least `interval` apart.
    for (let i = 0; i + rule.limit < times.length; i++)
      expect(times[i + rule.limit]! - times[i]!).toBeGreaterThanOrEqual(rule.interval * 1000)
  }, 20_000)
})
