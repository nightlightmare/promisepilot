# Stage 3: distributed rate limit (RateStore, createDistributedLimiter, memoryRateStore)

Stage 3 (`docs/spec.md` §4 and §10 "Distributed rate limit", `docs/design/stage-3.md` Q45–Q52,
ADR 30, ADR 33).

## What to build

- `RateStore` / `RateRule` types, `createDistributedLimiter({ store, limit, interval, prefix,
  failOpen, clock })` with `run(key, fn, { signal })` and `get(key)` (a `Runner`), and
  `memoryRateStore({ clock })`, in `packages/promisepilot/src/distributed/`.
- Validation at creation: `limit` integer ≥ 1, `interval` finite > 0 (`RangeError: Invalid
  <option>`).
- Per key: FIFO waiters; only the head calls `store.take(prefix + key, { limit, interval })`; `0`
  starts the head's task and moves to the next waiter; `w > 0` sets one timer for `w` ms on the
  clock, then asks again. No timer and no key entry while nobody waits.
- Abort: an already aborted signal rejects before touching the store; a waiter's abort rejects at
  once and removes it; a head aborted while its `take` is in flight hands a `0` result to the next
  waiter (lost if none). One `abort` listener per waiter, removed when it settles.
- Store errors: reject the head with the store's error (or run it with `failOpen: true`); the next
  waiter becomes head and asks again.
- `memoryRateStore`: the sliding window of `{ limit, interval }` per key on the injected clock;
  keys with no recent starts are dropped.
- A shared `RateStore` contract test suite (exported from the test helpers) that `redisStore`
  (slice 07) reuses.
- New entry point `promisepilot/distributed`; not re-exported from the root.

## Acceptance criteria

- [ ] Unit tests on the manual clock for every rule above, including the hand-over to the next
      waiter, store rejections with and without `failOpen`, and keys created and dropped.
- [ ] Contract suite passes for `memoryRateStore`: at most `limit` starts in any `interval`, the
      returned wait is exact (a `take` at `now + wait` succeeds), keys are independent.
- [ ] fast-check: N simulated processes (N distributed limiters on one `memoryRateStore`) with
      random arrivals, durations and aborts: no window of `interval` ms holds more than `limit`
      starts, every task settles once, no timer is left.
- [ ] Listener-leak test, unhandled-rejection guard, memory test (100 000 tasks over 25 000 keys,
      heap back within ±5 %).
- [ ] `expectTypeOf` for `run` result inference and `get(key)` as `Runner`.
- [ ] 100% coverage of `src/distributed/`.
- [ ] `size-limit`: `createDistributedLimiter` ≤ 0.7 kB, `memoryRateStore` ≤ 0.35 kB, whole
      ≤ 0.9 kB (or an ADR with the smallest honest limit).
- [ ] Dist smoke for `./distributed` on Node 20, Bun and Deno.
- [ ] README section "Distributed rate limits" (composition with a local `createLimiter`, a global
      key, `failOpen`, pointer to `@promisepilot/redis`); spec §10 item marked implemented;
      changeset (core minor).

## Dependencies

Depends on 01. Independent of 04 and 06.
