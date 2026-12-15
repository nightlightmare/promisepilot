# Stage 4: memoizeAsync (promisepilot/cache)

Add the `promisepilot/cache` subpath with `memoizeAsync(fn, opts)`, a memoizer with TTL,
stale-while-revalidate, per-key deduplication, per-caller `AbortSignal`s, a bounded LRU and no
timers. This is the core `0.3.0` feature.

Spec: `docs/spec.md` §4 (Cache block), §10 "Stage 4 → Cache". Decisions:
`docs/design/stage-4.md` Q3–Q37, ADR 39, ADR 40.

## What to build

- `packages/promisepilot/src/cache/memoize.ts` and `src/cache/index.ts` exporting
  `memoizeAsync`, `AbortError` and the types `MemoizeOptions`, `MemoizedFn`, `CacheStatus`.
- `memoizeAsync(fn, { key?, ttl?, staleWhileRevalidate?, maxKeys?, clock? })` with ADR 12's three
  overloads; the memoized function is `(...args: [...A, signal?: AbortSignal]) => Promise<T>` plus
  `delete(...args)`, `clear()`, `status(...args)`, `size`.
- Behaviour exactly as ADR 39: fresh / stale (one background refresh) / in flight (join) /
  missing or expired (call); waiters and cancellation when the last waiter leaves (shared signal
  aborted with that caller's `AbortError`, entry dropped, late result ignored); callers without a
  signal and background refreshes never leave; already aborted signals reject before anything;
  errors never cached; failed refresh swallowed, stale value kept until its expiry; `maxKeys`
  drops settled entries LRU first, never in-flight ones; lazy expiry plus a sweep at most once per
  `ttl + staleWhileRevalidate`; `delete`/`clear` semantics; `status`/`size`; validation with
  `RangeError: Invalid <option>`.
- `tsdown.config.ts` entry `cache`, `package.json` `exports["./cache"]` (nested import/require
  with `.d.ts`/`.d.cts`, like the others); not re-exported from `src/index.ts`.
- Do not extract the keyed limiter's LRU into a shared module unless `createKeyedLimiter()`'s
  measured size does not grow (Q21).

## Acceptance criteria

- [ ] Unit tests on the manual clock for every rule of ADR 39 (spec §6.1 "memoizeAsync"),
      including: the trailing signal is never part of the key; a signal from `new
      AbortController()` vs a non-signal last argument; `key` throwing and `JSON.stringify` of a
      `bigint` reject; `ttl: 0` with and without `staleWhileRevalidate`; `Infinity` for every
      option; a recursive same-key call does not settle (documented, test with a timeout guard).
- [ ] fast-check model-based property test as spec §6.2 "memoizeAsync" (reference model in
      `test/helpers`).
- [ ] Listener-leak test (10 000 calls on one long-lived signal → 0 listeners left),
      unhandled-rejection guard on failed/cancelled refreshes and cancelled shared calls, and the
      memory test (100 000 distinct keys, `maxKeys: 1000`, heap ±5 %) (spec §6.3).
- [ ] No timer is ever scheduled: the manual clock's pending timer count stays 0 in every test.
- [ ] `expectTypeOf` tests: the three overloads, the optional trailing signal, `delete`/`status`
      argument types, `MemoizedFn` assignability to `latest`/`debounceAsync` inputs.
- [ ] 100 % coverage of `src/cache/**` (package coverage run).
- [ ] `size-limit`: `./cache: memoizeAsync()` ≤ 0.9 kB and `./cache (whole subpath)` ≤ 0.95 kB;
      every existing budget still passes (the root is unchanged). If a budget cannot be met, an
      ADR records the measured smallest honest limit.
- [ ] `scripts/smoke.mjs` imports `promisepilot/cache` (ESM and CJS) and runs a fresh/stale/miss
      sequence; passes on Node 20, Bun and Deno in CI.
- [ ] `publint` and `attw` pass with the new export.
- [ ] README: section "Caching async results" (basic use, stale-while-revalidate, caller signals,
      invalidation, the server-side shared-cache warning, "`dedupe` or `memoizeAsync`?") and the
      API entry `promisepilot/cache`; the status blurb mentions the cache.
- [ ] `GLOSSARY.md`: fresh, stale, expired, stale-while-revalidate, background refresh, waiter,
      memoized function.
- [ ] `docs/spec.md` §10 Cache marked implemented with the measured sizes.
- [ ] Changeset: `promisepilot` minor ("Add promisepilot/cache with memoizeAsync").

## Dependencies

None.
