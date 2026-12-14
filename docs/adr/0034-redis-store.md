# 34. One @promisepilot/redis package for Redis, Valkey and Upstash, with a sliding-window log

- Status: accepted
- Date: 2026-12-14

## Context

The roadmap plans two packages, `@promisepilot/redis` and `@promisepilot/upstash`, implementing
`RateStore` (ADR 33). ioredis calls scripts positionally (`eval(script, numKeys, ...keys,
...args)`), node-redis v4/v5 as `eval(script, { keys, arguments })` with camel-case `evalSha`, and
`@upstash/redis` as `eval(script, keys, args)` / `evalsha(sha, keys, args)`. All three run the same
Lua. Rate limiters on Redis commonly use a fixed window (`INCR` + `PEXPIRE`, up to `2 × limit`
across a boundary), a two-window approximation, a sorted-set log, or GCRA (a token bucket).

## Decision

- **One package.** `@promisepilot/redis` exports `redisStore(client)`, which accepts ioredis (and
  its fork iovalkey), node-redis and `@upstash/redis`, detected by shape (`evalSha` → node-redis,
  `defineCommand` → ioredis, otherwise `eval(script, keys, args)`). `@promisepilot/upstash` is not
  created; the README and keywords name Upstash. No runtime dependencies; clients are passed in,
  not peers. Peer: `promisepilot` (for types).
- **Algorithm.** A sliding-window log in one sorted set per key: read `TIME`, remove members older
  than `interval`, and if fewer than `limit` remain add one (member unique per call) and set
  `PEXPIRE` to `interval`, returning `0`; else return `oldest + interval - now`, rounded up to
  whole ms. This is exactly the local `{ limit, interval }` semantics.
- **Sending.** `EVALSHA` with the SHA-1 precomputed at build time (a test checks it), `EVAL` after
  a `NOSCRIPT` error. One key per call, so Redis Cluster works; a `{hash tag}` may go in the
  prefix.
- **Supported servers:** Redis ≥ 7, Valkey ≥ 7.2, Upstash (single region recommended).

## Consequences

One script to maintain and one package to release and trust. Memory per key is `O(limit)`, fine
for API quotas; very large limits (tens of thousands per interval) would want another algorithm,
which a later `rule` variant can add. If Upstash ever needs behaviour the shared script cannot
give, an `@promisepilot/upstash` package can still be added.
