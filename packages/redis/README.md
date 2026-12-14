# @promisepilot/redis

A Redis, Valkey and Upstash **rate store** for
[promisepilot](https://github.com/nightlightmare/promisepilot#distributed-rate-limits)'s
distributed rate limiter. One Lua script keeps a sliding-window log per key, so "100 requests per
minute per API key" holds across every process that shares the server.

- Works with **ioredis** (and iovalkey), **node-redis** v4/v5 and **`@upstash/redis`**: pass the
  client you already have.
- Exactly the local `{ limit, interval }` semantics: at most `limit` starts in any `interval` ms,
  measured by the server's clock, so machines with skewed clocks agree.
- One key per call: works with Redis Cluster.
- Zero dependencies, ESM and CJS with types, about 0.5 kB min+gzip.

```sh
npm install promisepilot @promisepilot/redis
```

## Usage

```ts
import { createDistributedLimiter } from 'promisepilot/distributed'
import { redisStore } from '@promisepilot/redis'

// At most 100 requests per minute per API key, across every process sharing this Redis.
const quota = createDistributedLimiter({
  store: redisStore(redis),
  limit: 100,
  interval: 60_000,
})

const call = (apiKey: string, path: string, signal?: AbortSignal) =>
  quota.run(apiKey, (signal) => fetch(`${base}${path}`, { signal }), { signal })
```

`redisStore(client)` returns a `RateStore`; the limiter does the waiting (a local FIFO queue per
key, one store request in flight per key per process). See the
[promisepilot README](https://github.com/nightlightmare/promisepilot#distributed-rate-limits) for
`run`, `get`, `prefix`, `failOpen` and abort handling.

### ioredis or iovalkey

```ts
import { Redis } from 'ioredis' // or: import Redis from 'iovalkey'

const store = redisStore(new Redis(process.env.REDIS_URL))
```

`new Cluster(...)` works the same way. The store calls `evalsha`/`eval` directly; it does not
`defineCommand` anything on your client.

### node-redis

```ts
import { createClient } from 'redis'

const redis = createClient({ url: process.env.REDIS_URL })
await redis.connect()
const store = redisStore(redis)
```

### Upstash (edge runtimes)

`@upstash/redis` talks HTTP, so the store runs wherever `fetch` does: Vercel Edge, Cloudflare
Workers, Deno Deploy, Bun.

```ts
import { Redis } from '@upstash/redis'

const store = redisStore(Redis.fromEnv()) // UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN
```

Each `take` is one HTTP request. A single-region database is recommended: Upstash notes that
scripts like this one are more expensive with multi-region replication.

### Other clients

The client is recognised by its shape: a camel-case `evalSha` means node-redis, `defineCommand`
means ioredis (positional `evalsha(sha, numKeys, key, ...args)`), anything else is called as
`evalsha(sha, keys, args)` and `eval(script, keys, args)`. Wrap any other client to that last
shape:

```ts
const store = redisStore({
  evalsha: (sha, keys, args) => myClient.command('EVALSHA', sha, keys.length, ...keys, ...args),
  eval: (script, keys, args) => myClient.command('EVAL', script, keys.length, ...keys, ...args),
})
```

The script is sent with `EVALSHA` first; on a `NOSCRIPT` error (a new server, `SCRIPT FLUSH`, a
failover) it is sent once with `EVAL`, which loads it. Any other error rejects `take` as is, and
the limiter rejects the caller with it (or runs the task with `failOpen: true`).

## Composing with a local limiter

The distributed limiter limits the **rate** only. For "10 per second across the cluster, 4 at once
per process", nest it inside a local `createLimiter`:

```ts
import { createLimiter } from 'promisepilot/limiter'

const remote = createDistributedLimiter({ store: redisStore(redis), limit: 10, interval: 1000 })
const local = createLimiter({ concurrency: 4 })

const getUser = local.wrap((id: string) =>
  remote.run('users-api', (signal) => api.getUser(id, { signal })),
)
```

## How it works

One sorted set per key. Each `take(key, { limit, interval })` runs one script atomically:

1. read the server time (`TIME`, in µs);
2. remove starts older than `interval` (`ZREMRANGEBYSCORE`) and count the rest (`ZCARD`);
3. under `limit`: add this start (`ZADD`, scored by the time), set `PEXPIRE interval`, return `0`;
4. otherwise return the ms until enough starts have expired, rounded up; nothing is recorded.

Refused calls are not counted, so callers waiting for the quota do not eat it. The key expires
`interval` ms after its last start, so idle keys cost nothing.

**Memory is `O(limit)` per key**: up to `limit` small sorted-set members while the key is active.
That suits API quotas (hundreds or a few thousand per window); for tens of thousands of starts per
window per key, a counter-based algorithm would be cheaper.

### Keys and Redis Cluster

The key is the limiter's `prefix` (default `promisepilot:`) plus your key. The script touches that
one key only, so it runs on Redis Cluster. To keep all limiter keys on one slot (for example to
inspect them together), put a hash tag in the prefix:

```ts
createDistributedLimiter({
  store: redisStore(cluster),
  prefix: '{rate}:',
  limit: 100,
  interval: 60_000,
})
```

## Supported servers

- Redis ≥ 7 (scripts that call `TIME` need effect replication, the only mode since Redis 7);
- Valkey ≥ 7.2;
- Upstash (single region recommended).

Tested in CI with ioredis and node-redis on Redis 7 and Valkey 8, and with `@upstash/redis` on
the Upstash REST emulator.

## License

MIT
