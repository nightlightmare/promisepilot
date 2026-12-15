# 43. memoizeAsync: details settled in implementation, and its size budget

- Status: accepted
- Date: 2026-12-15
- Supersedes: the `./cache` budgets of ADR 40 (`memoizeAsync()` 0.9 kB, whole 0.95 kB)
- Amends: ADR 39 (when `maxKeys` drops entries, what counts as use, details it left open)

## Context

ADR 39 fixes what `memoizeAsync` does. Implementing it showed that "settled entries are
dropped when a new key would exceed `maxKeys`" cannot keep the invariant of spec §6.2 (settled
entries ≤ `maxKeys` after every call): two new keys in flight at once both settle, and the next
call is a hit, so nothing is dropped. It also left a few details open, and the design estimate of
ADR 40 (`memoizeAsync()` ≤ 0.9 kB) did not survive measurement.

## Decision

- **The bound applies when a call settles.** When a key's call ends and the key keeps a value
  (a new one, or a stale one after a failed refresh), settled entries over `maxKeys` are dropped,
  least recently used first. Entries with a call in flight are never dropped, so `size` may
  exceed `maxKeys` while calls are in flight, as ADR 39 says, but settled entries never do. A new
  key that fails or is cancelled evicts nothing. Settled keys are kept in recency order in a `Set`
  of their own (the keyed limiter's `idle` set, ADR 22), so dropping one never walks past entries
  in flight: a burst of 50 000 concurrent new keys with `maxKeys: 10` stays linear (a single
  recency-ordered `Map` turned quadratic there, re-inserted keys leaving deleted slots at its
  front for every pass to skip).
- **Recency.** A call that is not rejected up front moves its key to the most recently used end,
  and so does the end of the key's call when the key keeps a value: the keyed limiter's rule
  (ADR 22), where a key becoming idle counts as use. `status`, `delete` and `size` touch nothing.
- **Expiry is judged by age.** A value is fresh while `now - settled < ttl`, stale while
  `< ttl + staleWhileRevalidate`, expired after; nothing is rewritten when it expires. An expired
  entry without a call in flight behaves as a missing key, and is removed by the sweep (on a call,
  when `now` is past the last sweep time plus `ttl + staleWhileRevalidate`, starting after time
  `0`, so at most once per `ttl + staleWhileRevalidate` ms and at most once per clock tick when
  that is `0`), by `size`, or replaced by the next call of its key. Until then it counts against
  `maxKeys` like any settled entry. A refresh that fails after its stale value expired leaves the entry to the same
  sweep.
- **`fn` runs synchronously** when a call starts; the key's call is registered before `fn` runs,
  so a recursive call with the same key joins it and never settles (ADR 39, documented).
- **`delete` and `status` ignore a trailing `AbortSignal`**, like a call does, so an observer can
  pass a call's arguments as they are. A throwing `key` throws from `delete` and `status`
  (only the memoized function itself turns it into a rejection).
- **A deleted refresh belongs to its waiters.** `delete` aborts a background refresh nobody
  joined; one that callers joined (after the value expired) runs on for them, and is aborted when
  the last of them leaves, like any call nobody would store.
- **No shared LRU module** (stage-4 Q21): the cache keeps its own few lines; `createKeyedLimiter()`
  is unchanged.
- **Budget** (min+gzip, measured): `import { memoizeAsync } from 'promisepilot/cache'` ≤ 0.95 kB
  (949 B); the whole subpath ≤ 1.0 kB (976 B). The error classes with `toAbortError` and `fail`
  are about 0.2 kB of it. Compaction already done: only `clock.now()` is read (`Date.now` by
  default, so the default clock with its timers is not bundled), no helper modules beyond
  errors and `fail`, the call state lives on the entry, and expiry needs no per-key bookkeeping.
  What is left is the behaviour ADR 39 asks for. `memoizeAsync()` has 1 B of headroom: a change
  that grows it needs a new measurement and, if still honest, a new limit here.

## Consequences

`memoizeAsync` costs about 50 B more than ADR 40 estimated and stays under `p-memoize`'s 965 B
while adding expiry, stale-while-revalidate, signals and a bound. Settled entries are bounded at
all times, not only when keys are added. An expired entry may occupy a `maxKeys` slot until the
next sweep, so in a cache full of expired entries a live one can be dropped before them; `ttl +
staleWhileRevalidate` bounds how long.
