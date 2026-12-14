# 33. RateStore.take and a separate distributed limiter

- Status: accepted
- Date: 2026-12-14

## Context

The roadmap sketches a `RateStore` interface (`increment(key, window)`) for rate limits shared by
several processes. The local rate state is synchronous: `RateStrategy` is `(now) => take`, and
`take(now)` returns `0` (start recorded) or the ms to wait (ADR 20). A store answers over the
network, so it is asynchronous. `createLimiter` has no room in its budget and must not grow new
branches (ADR 15). A bare increment also counts starts that were refused.

## Decision

- **Interface.** `RateStore` is `{ take(key, rule): Promise<number> }` with
  `rule = { limit, interval }`: atomically, when fewer than `limit` starts were recorded for `key`
  in the last `interval` ms, record one and resolve `0`; otherwise record nothing and resolve the
  ms until a start may happen. The time is the store's own clock (Redis server time), so machines
  with skewed clocks agree. `rule` is an object so a token-bucket variant can be added later.
- **Semantics** are the local sliding window: across all processes sharing a store and a key, at
  most `limit` starts in any `interval` ms.
- **Limiter.** `createDistributedLimiter({ store, limit, interval, prefix, failOpen, clock })` in
  `promisepilot/distributed`, with `run(key, fn, { signal })` and `get(key)` returning a
  `Runner`. It limits the rate only; concurrency stays local (compose a `createLimiter`). The
  store key is `prefix + key` (default prefix `promisepilot:`).
- **Local queue.** Per key, callers wait in FIFO order and only the head calls `take`; on a wait it
  sets one timer for the returned ms and asks again. No timer exists while nobody waits, and an
  empty key queue is dropped. An aborted waiter leaves at once; a start the store recorded for a
  head that aborted meanwhile goes to the next waiter, or is lost if there is none. No jitter.
- **Store failures** reject that caller with the store's error, unless `failOpen: true`, which
  runs it. The next waiter tries `take` again.
- **`memoryRateStore({ clock })`** implements the contract in memory: tests, single-process use,
  and the reference for the shared contract test suite.

## Consequences

Users combine two objects for "N per second across the cluster, M at once per process". Waiting
callers cost one store request per key per process per wake-up, not one per caller. A start
recorded for an aborted head with no successor is counted although nothing ran; this errs on the
side of the remote quota.

## Implementation notes

Details settled when `promisepilot/distributed` was implemented (no change to the decisions above):

- **Started tasks.** Once `fn` has been called, `run` settles with `fn`'s result; a later abort is
  left to `fn` and its signal (the caller's). The limiter limits starts only and has nothing to
  free when a task ends, so there is no reason to reject ahead of `fn`.
- **Listeners.** Each waiting caller has its own `abort` listener (removed when it leaves the
  queue), not one shared listener per signal as in `createLimiter`. Shared listeners would cost
  bytes the 0.7 kB budget does not have. The price: Node's `addEventListener` scans a signal's
  listeners, so thousands of callers waiting at once on one signal cost O(n²); normal use (a
  signal per request, a few waiters per key) is unaffected.
- **`memoryRateStore` cleanup.** Expired keys are dropped by a full sweep on `take`, at most once
  per `interval` of that call, so the cost per `take` stays constant on average and no timer runs.
  A sweep from the front of an insertion-ordered map was tried first and turned quadratic, as
  deleted map slots are skipped on every iteration until the map rehashes.
- **`Runner`** is declared in `promisepilot/distributed` (structural, the same shape as in
  ADR 32); a shared declaration can replace it without changing the type.
- **Sizes** (min+gzip): `createDistributedLimiter` 0.69 kB, `memoryRateStore` 0.24 kB, whole
  subpath 0.87 kB, within the ADR 30 budgets.
