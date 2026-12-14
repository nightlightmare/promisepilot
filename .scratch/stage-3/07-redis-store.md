# Stage 3: @promisepilot/redis (redisStore for Redis, Valkey and Upstash)

Stage 3 (`docs/spec.md` §8 and §10 "Distributed rate limit", `docs/design/stage-3.md` Q5,
Q53–Q58, ADR 34).

## What to build

- New package `packages/redis` (`@promisepilot/redis`, version `0.1.0` via its first changeset):
  ESM + CJS with types, `sideEffects: false`, `engines.node >= 20`,
  `publishConfig: { access: "public", provenance: true }`, peer
  `promisepilot: ">=0.N.0 <1"` (N = the core minor that shipped slice 05), dev dependency
  `promisepilot: "workspace:*"`, no runtime dependencies; own README, CHANGELOG, LICENSE copy on
  `prepack`, `size-limit`, smoke script.
- `redisStore(client, opts?)` returning a `RateStore`; client detected by shape: `evalSha`
  (node-redis v4/v5), `defineCommand` (ioredis/iovalkey), otherwise `eval(script, keys, args)` /
  `evalsha(sha, keys, args)` (`@upstash/redis` or a wrapped client).
- The Lua sliding-window log: `TIME`, `ZREMRANGEBYSCORE` older than `interval`, `ZCARD`; under
  `limit`: `ZADD` with a unique member, `PEXPIRE interval`, return 0; else return
  `ceil(oldest + interval - now)` in ms. One key per call.
- `EVALSHA` with a build-time SHA-1 constant, `EVAL` on `NOSCRIPT`.

## Acceptance criteria

- [ ] Unit tests with recorded client shapes for all three call conventions, `NOSCRIPT`
      fallback, error propagation, and a test that the SHA-1 constant matches the script text;
      100% coverage.
- [ ] CI job `redis` with service containers `redis:7`, `valkey/valkey:8` and
      `hiett/serverless-redis-http` (Upstash REST emulator): the shared `RateStore` contract suite
      from slice 05 passes with ioredis, node-redis and `@upstash/redis`.
- [ ] Concurrency test: many clients take on one key concurrently; the recorded server times never
      hold more than `limit` starts in any `interval`.
- [ ] Redis Cluster note verified: one key per script; a hash-tagged prefix works (unit-level).
- [ ] `size-limit`: `import { redisStore }` ≤ 0.8 kB min+gzip.
- [ ] publint/attw on the packed tarball; the packed manifest has no `workspace:` range.
- [ ] README (setup with each client, Upstash on edge runtimes, composition with
      `createDistributedLimiter` and a local limiter, memory `O(limit)` per key, supported
      servers); the core README links to it; changeset for `@promisepilot/redis` (minor → 0.1.0).
- [ ] Optional. Needs: maintainer — Upstash database secrets (slice 03) for a live smoke test;
      skipped when the secrets are absent.
- [ ] First publish. Needs: maintainer — slice 03 steps for `@promisepilot/redis` after merge.

## Dependencies

Depends on 02 and 05. Publishing depends on 03.
