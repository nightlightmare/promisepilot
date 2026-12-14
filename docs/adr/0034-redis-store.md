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

## Implementation notes

Details settled when `@promisepilot/redis` was implemented (no change to the decisions above):

- **API.** `redisStore(client)` takes no options: the key prefix belongs to the limiter
  (`prefix`), and nothing else needed configuring. The design's `opts?` can be added later without
  a breaking change.
- **ioredis** is recognised by `defineCommand` but called with positional `evalsha(sha, 1, key,
  ...args)` / `eval(script, 1, key, ...args)`, not through `defineCommand`: that would add a method
  to the user's client and keep ioredis's own SHA and fallback next to ours. All three conventions
  share one `NOSCRIPT` path (an error whose message contains `NOSCRIPT`; node-redis, ioredis and
  Upstash all say so), which sends `EVAL` once; other errors propagate unchanged.
- **Times in µs.** The script works in microseconds (`TIME` gives seconds and µs; 16-digit
  integers are exact as doubles) and passes numbers to Redis through `string.format('%.17g')`, so
  no digit is lost to Lua's default 14-digit number formatting. The returned wait is rounded up to
  whole ms.
- **Unique members** are `<µs>:<count after removal>`, with no random argument from the client:
  within one µs the removal bound is the same, so the count only grows and two starts never share
  a member.
- **The wait** is for the start `limit` places from the newest (`ZRANGE key n-limit n-limit`),
  as in `memoryRateStore`; it equals "the oldest" unless the limit of a key was lowered.
- **Tests.** The shared contract suite is imported from `packages/promisepilot/test/helpers`; the
  package type-checks and tests against the core's source (a `paths` mapping and a Vitest alias),
  so no core build is needed first, and the core stays an external peer in `dist`. Integration
  tests skip unless `REDIS_URL`, `VALKEY_URL` or `SRH_URL`/`SRH_TOKEN` are set (the CI `redis`
  job), and also run against a real Upstash database when `UPSTASH_REDIS_REST_URL`/`_TOKEN` are.
  The concurrency test polls the sorted set faster than `interval` (every start stays in it at
  least that long) and checks the union of the server times it saw.
- **Peer range** `promisepilot >=0.2.0 <1`: `0.2.0` is the core minor that ships
  `promisepilot/distributed`. Until that version PR lands, the workspace core is `0.1.0`, and
  `changeset status`/`version` print a warning that the peer range does not include it; the
  version PR runs fine (it bumps the core to `0.2.0`). Changesets rewrites the range to
  `>=0.2.0 <1.0.0-0`, which means the same.
- **Size:** `import { redisStore }` 0.52 kB min+gzip of the 0.8 kB budget.
