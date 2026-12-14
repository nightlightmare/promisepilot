# @promisepilot/redis

## 0.1.0

### Minor Changes

- a3d76a4: First release of `@promisepilot/redis` (stage 3): `redisStore(client)`, a `RateStore` for `createDistributedLimiter` (`promisepilot/distributed`) in Redis, Valkey or Upstash.
  
  - Works with ioredis (and iovalkey), node-redis v4/v5 and `@upstash/redis`, recognised by shape; any other client can be wrapped to `evalsha(sha, keys, args)` / `eval(script, keys, args)`. No runtime dependencies.
  - A sliding-window log in one sorted set per key, updated atomically by one Lua script on the server's clock (`TIME`): at most `limit` starts in any `interval` ms, exactly the local `{ limit, interval }` semantics. Refused calls are not counted. Memory is `O(limit)` per key; keys expire `interval` ms after their last start.
  - `EVALSHA` with a precomputed SHA-1, `EVAL` once after `NOSCRIPT`. One key per call, so Redis Cluster works; a `{hash tag}` may go in the limiter's `prefix`.
  - Supported servers: Redis ≥ 7, Valkey ≥ 7.2, Upstash. Peer dependency: `promisepilot >=0.2.0 <1`.
  - Size: `redisStore` 0.52 kB min+gzip.
