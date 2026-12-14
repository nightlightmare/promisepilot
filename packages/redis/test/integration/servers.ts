import { Redis as Upstash } from '@upstash/redis'
import { Redis as IoRedis } from 'ioredis'
import { createClient } from 'redis'
import type { RedisStoreClient } from '../../src/index'

/** Environment of the integration tests; a server whose variables are missing is skipped. */
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } })
  .process.env

/** A connected client of one kind on one server, with what the tests need besides the store. */
export interface Connection {
  client: RedisStoreClient
  /** `ZRANGE key 0 -1 WITHSCORES` as `[member, score]` pairs. */
  log(key: string): Promise<[string, number][]>
  /** `PTTL key`. */
  pttl(key: string): Promise<number>
  /** `SCRIPT FLUSH`: the next `EVALSHA` fails with `NOSCRIPT`. */
  flush(): Promise<void>
  close(): Promise<void>
}

export interface Server {
  name: string
  connect(): Promise<Connection>
}

const pairs = (flat: unknown[]): [string, number][] => {
  const out: [string, number][] = []
  for (let i = 0; i < flat.length; i += 2) out.push([String(flat[i]), Number(flat[i + 1])])
  return out
}

const ioredis =
  (url: string): Server['connect'] =>
  async () => {
    const client = new IoRedis(url)
    return {
      client,
      log: async (key) => pairs(await client.zrange(key, 0, -1, 'WITHSCORES')),
      pttl: (key) => client.pttl(key),
      flush: async () => void (await client.script('FLUSH')),
      close: async () => void (await client.quit()),
    }
  }

const nodeRedis =
  (url: string): Server['connect'] =>
  async () => {
    const client = createClient({ url })
    await client.connect()
    return {
      client,
      log: async (key) => pairs(await client.sendCommand(['ZRANGE', key, '0', '-1', 'WITHSCORES'])),
      pttl: (key) => client.pTTL(key),
      flush: async () => void (await client.scriptFlush()),
      close: async () => void client.destroy(),
    }
  }

const upstash =
  (url: string, token: string): Server['connect'] =>
  async () => {
    const client = new Upstash({ url, token, automaticDeserialization: false })
    return {
      client,
      log: async (key) => pairs(await client.zrange(key, 0, -1, { withScores: true })),
      pttl: (key) => client.pttl(key),
      flush: async () => void (await client.scriptFlush()),
      close: async () => {},
    }
  }

/** Every server and client configured in the environment. */
export function servers(): Server[] {
  const list: Server[] = []
  for (const [server, url] of [
    ['Redis', env.REDIS_URL],
    ['Valkey', env.VALKEY_URL],
  ] as const) {
    if (!url) continue
    list.push({ name: `ioredis on ${server}`, connect: ioredis(url) })
    list.push({ name: `node-redis on ${server}`, connect: nodeRedis(url) })
  }
  if (env.SRH_URL && env.SRH_TOKEN)
    list.push({
      name: '@upstash/redis on the REST emulator',
      connect: upstash(env.SRH_URL, env.SRH_TOKEN),
    })
  // Optional live smoke test against a real Upstash database (repository secrets).
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN)
    list.push({
      name: '@upstash/redis on Upstash',
      connect: upstash(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN),
    })
  return list
}
