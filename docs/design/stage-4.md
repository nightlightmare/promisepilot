# Stage 4 design: cache, codemod, comparison

Design pass for the next release: core `0.3.0` with a new `promisepilot/cache` subpath
(`memoizeAsync`), a new package `@promisepilot/migrate` (spec §10 stage 4: the codemod), and a
reproducible comparison with p-* and bottleneck (spec §10 stage 4: the comparison table). The
three items were decided by the maintainer at the plan level; this pass designs them in detail.

Run as a grilling session: every question lists the options considered and the adopted answer.
The maintainer pre-approved every recommended answer; where a recommendation would have broken a
principle of `docs/spec.md`, the compliant option was adopted instead and the entry says so.
Decisions that are hard to reverse or surprising also have an ADR (39–42). Implementation slices
are drafted in `.scratch/stage-4/`.

## Facts checked for this pass

Checked on 2026-12-15 against the npm registry, the packages' own type definitions and this
repository at `ec3644c`.

- **Sizes at the start of stage 4** (`pnpm size` on `main`, min+gzip): whole package 5.84 kB of
  6.5 kB; `retry()` 1.2 of 1.2 kB; `createLimiter()` 1.24 of 1.25 kB; `createKeyedLimiter()`
  1.55 of 1.6 kB; `./observe` whole 2.63 of 2.65 kB; `observeLimiter()` 860 B of 900 B. The root
  and `./observe` have no room for new code.
- **Latest versions**: `p-retry` 9.0.0, `p-limit` 7.3.3, `p-throttle` 8.1.1, `p-debounce` 6.0.0,
  `p-memoize` 9.0.0, `p-queue` 10.0.0, `bottleneck` 2.19.5 (last published 2019, no newer
  release), `jscodeshift` 17.4.1. `p-retry`, `p-debounce`, `p-memoize` and `p-queue` need
  Node ≥ 22; `p-limit` and `p-throttle` Node ≥ 20. All p-* packages are ESM-only; bottleneck is
  CommonJS with bundled types.
- **`p-memoize` 9** (`dist/index.d.ts`): `pMemoize(fn, { cacheKey, cache, shouldCache })`,
  `pMemoizeDecorator(options)`, `pMemoizeClear(fn)`. The default key is the **first argument**
  compared by identity; `cache` is any `{ has, get, set, delete?, clear? }` and may be async
  (default `new Map()`, kept forever); `cache: false` only dedupes concurrent calls; rejections
  are never cached. No TTL (the README points to `expiry-map`), no stale-while-revalidate, no
  `AbortSignal`, no size bound. One runtime dependency (`mimic-function`).
- **`p-retry` 9**: `pRetry(input(attemptNumber), options)`, `makeRetriable(fn, options)`,
  `AbortError`. Options `retries` (10), `factor` (2), `minTimeout` (1000), `maxTimeout`
  (`Infinity`), `randomize` (false), `maxRetryTime`, `signal`, `unref`, `onFailedAttempt(ctx)`,
  `shouldRetry(ctx)`, `shouldConsumeRetry(ctx)`; `ctx` is `{ error, attemptNumber, retriesLeft,
  retriesConsumed, retryDelay }`. Before v7 the callbacks received the error itself (with
  `attemptNumber` on it), so the callback shape depends on the major version.
- **`p-limit` 7**: `pLimit(concurrency | { concurrency, rejectOnClear })` returns a callable
  `limit(fn, ...args)` with `activeCount`, `pendingCount`, a writable `concurrency`,
  `clearQueue()` and `map(iterable, mapper)`; `limitFunction(fn, options)`. No `AbortSignal`.
  `limit.map` is `Promise.all(Array.from(iterable, (value, index) => limit(mapper, value, index)))`.
- **`p-throttle` 8**: `pThrottle({ limit, interval, strict, signal, onDelay, weight })` returns
  `throttle(fn)`; one throttle instance shares one budget across every function it wraps; the
  throttled function has `isEnabled` and `queueSize`. The default algorithm uses fixed windows;
  `strict: true` is a sliding window that also spaces queued calls `interval / limit` apart
  once full (found in issue #57).
- **`p-debounce` 6**: `pDebounce(fn, wait, { before, signal })` (every call in a burst resolves
  with the result of the one invocation; `before: true` invokes on the leading edge and has no
  trailing call) and `pDebounce.promise(fn, { after })`.
- **bottleneck 2.19.5**: no `AbortSignal` support at all (jobs have `expiration`, the limiter
  has `stop()`); the main entry pulls in the clustering code, `bottleneck/light.js` does not.
- **jscodeshift 17.4.1**: the CLI's parsers are `babel` (default), `babylon`, `flow`, `ts`,
  `tsx`; flags include `--dry`, `--print`, `--extensions`, `--ignore-pattern`, `--gitignore`,
  `--run-in-band`, `--fail-on-error`. The README documents the JS API
  `require('jscodeshift/src/Runner').run(transformPath, paths, options)`, which resolves with
  `{ ok, nochange, skip, error, stats }`; workers `require` the transform file, so it must be
  loadable with `require`. A transform receives `api.stats(name)` and `api.report(msg)`.
  `jscodeshift/src/testUtils`' `applyTransform(module, options, input)` needs no Jest globals
  (`defineTest` does). The package has 17 runtime dependencies (Babel, recast, flow-parser).
- **Trial measurements** (throw-away probe outside the repository, not the final numbers):
  min+gzip of the default import with `size-limit` and this repository's preset: `p-limit`
  903 B, `p-retry` 1.88 kB, `p-throttle` 1.51 kB, `p-debounce` 693 B, `p-memoize` 965 B,
  `p-queue` 3.53 kB, `bottleneck` 14.6 kB, `bottleneck/light` 6.99 kB. `size-limit`'s
  `import: "{ default }"` does not parse (it generates `import { default } from …`), so default
  exports need generated entry files. Abort listeners left on one long-lived signal after 1 000
  operations: `p-retry` 0, `p-queue` 0, `p-debounce` 0, `p-throttle` 1 (with a new throttle per
  operation). The current p-* releases mostly clean up after themselves: the comparison must
  report measured values, not the "some leak listeners" impression from the README's "Why".
- **TypeScript 7** (the repository's compiler) accepts `(...args: [...A, AbortSignal?]) =>
  Promise<T>` for a generic `A`, and infers `A` from a function whose last parameter is an
  `AbortSignal`.
- **Releases**: `@promisepilot/otel`, `/redis` and `/react` each had a `0.0.0` published by hand
  before their first `0.1.0` went through `release.yml` (npm lists `0.0.0-stage`, `0.0.0`,
  `0.1.0`). `@promisepilot/migrate` does not exist on npm yet. `scripts/release.mjs` skips
  packages at `0.0.0` and orders packages by `dependencies` and `peerDependencies` only.

## A. Release shape

### Q1. What does the release contain, and how is it versioned?

- Options: (a) one core minor per feature, as in stages 2 and 3; (b) everything in one core
  release.
- **Adopted: (a).** Core `0.3.0` is the cache feature (`promisepilot/cache` and its observer,
  `observeMemoized`). `@promisepilot/migrate` starts at `0.1.0` and is released independently. The
  comparison changes only unpublished files (benchmarks, docs, the README), so it needs no core
  release of its own; README changes reach npm with the next core release.
- Why: keeps the one-feature-per-release rule; the codemod does not depend on the core at run time.

### Q2. What from spec §10 stage 4 is not in this pass?

- **Adopted:** the article "Why your debounce returns stale results" and its demo stay on the
  roadmap, outside the workspace (stage-3 Q71). Codemod transforms for `p-queue`, `p-map`,
  `p-timeout` and `delay` are deferred; the README's migration tables keep covering them by hand.
- Why: the maintainer scoped this release to three items.

## B. `promisepilot/cache`

### Q3. Where does it live, and is it re-exported from the root?

- Options: (a) a `./cache` subpath; (b) add it to `./timing` next to `dedupe`; (c) re-export it
  from the root.
- **Adopted: (a), not re-exported from the root** (decided at the plan level). Source in
  `packages/promisepilot/src/cache/memoize.ts`, entry `src/cache/index.ts`.
- Why: the root has 0.66 kB left of 6.5 kB; a subpath keeps the root budget and lets the cache grow
  (a future storage adapter) without touching `./timing`.

### Q4. What is the function called, and what does it return?

- Options: (a) `memoizeAsync`; (b) `memoize`; (c) `cached`.
- **Adopted: (a) `memoizeAsync(fn, opts?)`**, returning a `MemoizedFn`: a function with `fn`'s
  arguments, plus `delete(...args)`, `clear()`, `status(...args)` and a readonly `size`.
- Why: matches `debounceAsync`/`throttleAsync`; `memoize` alone reads as synchronous memoization.

### Q5. How does a caller pass its `AbortSignal`?

- Options: (a) as an optional trailing argument: the memoized function takes `fn`'s arguments
  followed by `signal?`; (b) a method `memoized.call(args, { signal })`; (c) no per-caller
  signal, like `dedupe`.
- **Adopted: (a).** `fn` gets a shared signal as its last argument (the `debounceAsync`
  convention); the memoized function has the same parameters, the signal being the caller's own
  and optional: `(...args: [...A, signal?: AbortSignal]) => Promise<T>`.
- Why: wrappers keep `fn`'s signature (spec §3 principle 2), so `latest(memoizeAsync(search))` and
  `debounceAsync(memoizeAsync(load), 300)` pass their own signals straight through. (c) would
  break the "AbortSignal-first" requirement; (b) is a second calling convention.

### Q6. How is the trailing signal told apart from an ordinary argument?

- Options: (a) the last argument is the caller's signal when it is `instanceof AbortSignal`;
  (b) by `fn.length`; (c) duck typing (`aborted` and `addEventListener`).
- **Adopted: (a).** The signal is removed before `key` sees the arguments, so it never changes
  the key.
- Why: `fn.length` ignores defaults and rest parameters; duck typing could take a domain object
  for a signal. A signal from another realm (an iframe, a test DOM) is an ordinary argument; the
  README says so.

### Q7. What are the type overloads?

- **Adopted:** the three overloads of ADR 12 (no parameters; signal as the last parameter; fixed
  parameters without a signal), each returning `MemoizedFn<A, T>` with
  `(...args: [...A, signal?: AbortSignal]) => Promise<T>`. `delete` and `status` take `A`.
- Why: identical to `debounceAsync`, `latest` and `hedged`, so `memoizeAsync(async (id: string)
  => …)` type-checks without an unused signal parameter.

### Q8. What is the default key?

- Options: (a) `JSON.stringify(args)`, as `dedupe`; (b) the first argument by identity, as
  `p-memoize`; (c) no default (require `key`).
- **Adopted: (a).** `key?: (...args: A) => unknown` may return any `Map` key (compared with
  SameValueZero), so `key: (user) => user` keys by identity.
- Why: one default across the package (ADR 10); (b) silently treats calls that differ in a later
  argument as equal.

### Q9. What if the key cannot be computed?

- **Adopted:** the call rejects with the thrown error (`JSON.stringify` of a `bigint` or a cycle,
  a throwing `key`); the memoized function never throws synchronously.
- Why: same as `dedupe` (ADR 10); callers handle one failure channel.

### Q10. What does `ttl` mean, and what is its default?

- Options for the default: (a) `Infinity` (memoize forever, bounded by `maxKeys`); (b) `0` (only
  join concurrent calls, as `dedupe`); (c) required.
- **Adopted: (a).** `ttl` is how long, in ms, a successful result is **fresh** after its call
  settled. `0` keeps nothing fresh (with `staleWhileRevalidate: 0`, only concurrent calls are
  joined).
- Why: "memoize" means "remember"; `p-memoize` also keeps values forever; `maxKeys` bounds memory.

### Q11. What is the stale-while-revalidate option?

- Options for the name: (a) `staleWhileRevalidate` (RFC 5861's directive name); (b) `swr`;
  (c) `stale`.
- **Adopted: (a), in ms, default `0`, `Infinity` allowed.** A result is fresh for `ttl` ms after
  it settled, **stale** for the next `staleWhileRevalidate` ms, and **expired** after that.
- Why: the HTTP name is the one people search for; a number of ms matches `ttl`.

### Q12. What does a call do in each state?

- **Adopted:**
  - fresh: resolves with the value; `fn` is not called;
  - stale: resolves with the stale value at once and starts one **background refresh** unless a
    call for that key is already in flight;
  - in flight (no usable value): joins the call in flight;
  - missing or expired: starts a call of `fn` and waits for it.
- Why: the stale caller never waits, and a burst of stale calls makes one refresh.

### Q13. What happens when a background refresh fails?

- Options: (a) drop the error, keep serving the stale value until it expires, let the next stale
  call refresh again; (b) the same with a backoff between refreshes; (c) an `onError` option.
- **Adopted: (a).** The rejection is handled internally (never an unhandled rejection) and
  nothing is cached.
- Why: "errors are never cached" holds; a backoff or a callback would be new API for a case
  `fn` can handle itself (wrap it in `retryable` or log inside it). The README says refresh errors
  are invisible.

### Q14. Who can cancel a background refresh?

- **Adopted:** only `delete` and `clear` (Q24). A background refresh counts as a waiter that
  never leaves; callers that join it (after the value expired) may leave without cancelling it.
- Why: nobody asked for it, so no caller's abort should end it; but forgetting a key must not
  leave work running for nobody.

### Q15. How are concurrent calls deduped?

- **Adopted:** at most one call of `fn` per key is in flight; every call for that key while it is
  in flight joins it (unless the key has a fresh or stale value, Q12). The first caller's
  arguments are the ones `fn` gets.
- Why: the core promise of memoization; equal keys mean equal arguments by contract.

### Q16. What happens when a caller's signal aborts?

- **Adopted:** that caller rejects at once with `AbortError` (our `toAbortError`: `cause` is the
  signal's reason; our `AbortError`/`TimeoutError` reasons pass through) and its listener is
  removed. The shared call keeps running while any other caller waits on it.
- Why: spec §3 principle 1 (every wait is interrupted at once, listeners are removed); one
  impatient caller must not fail the others.

### Q17. When is the shared call cancelled?

- **Adopted:** when its last waiter leaves. Callers without a signal never leave, so a call with
  one of them is never cancelled this way; a background refresh never is (Q14). The shared
  signal aborts with the last caller's `AbortError` (as `batch`, ADR 18), the entry is dropped
  at once (the next call starts afresh), and the cancelled call's late result or error is
  ignored and never cached.
- Why: decided at the plan level ("cancel it when nobody waits"); dropping the entry avoids a
  new caller joining a call that is being torn down.

### Q18. What does an already aborted signal do?

- **Adopted:** the call rejects at once with `AbortError`, even when a fresh value exists; `fn`
  is not called, no call is joined, and the key's LRU position is not touched.
- Why: every primitive rejects an already aborted signal before doing anything (`sleep`,
  `limiter.run`, `batch`).

### Q19. What happens on an error?

- **Adopted:** every caller waiting on the call rejects with the same error, and the key is
  released at once: nothing is cached, and the next call tries again. A stale value the failed call
  was refreshing stays until its own expiry (Q13).
- Why: decided at the plan level; same as `dedupe`.

### Q20. How is the number of keys bounded?

- Options: (a) `maxKeys` with LRU eviction of settled entries only; (b) LRU over every entry,
  in-flight ones included; (c) no bound by default.
- **Adopted: (a), `maxKeys` default `1000`** (an integer ≥ 1 or `Infinity`). When a new key would
  exceed it, settled entries are dropped least recently used first; entries with a call in flight
  are never dropped, so `size` may exceed `maxKeys` while many calls are in flight.
- Why: the keyed limiter's rule (ADR 22: busy keys are never dropped); dropping an in-flight entry
  would break deduplication for its later callers. Same default as `createKeyedLimiter`.

### Q21. Is the keyed limiter's idle-key/LRU code reused?

- Options: (a) extract a shared LRU module used by both; (b) reuse the semantics (idle-only
  eviction, LRU by `Map` insertion order, lazy expiry, no timers) and write the few lines again.
- **Adopted: (b); an extraction is allowed only if `createKeyedLimiter()` does not grow.**
- Why: `createKeyedLimiter()` is 1.55 of 1.6 kB and its LRU is fused with its `onIdle` watching;
  a shared helper would likely cost bytes there. The semantics, which users see, are shared.

### Q22. How do entries expire?

- Options: (a) one timer per entry, as `dedupe`; (b) lazily: an entry is checked when it is
  used, and a sweep drops expired entries; (c) a periodic timer.
- **Adopted: (b).** Expired entries are dropped when their key is used, and by a sweep on a call
  at most once per `ttl + staleWhileRevalidate` ms (no sweep when that is `Infinity`). `size`
  sweeps before it counts.
- Why: no timer is ever pending, so a cache keeps no process alive, works in Workers without
  timers at module scope, and needs no manual clock to test (the keyed limiter, ADR 22, and
  `memoryRateStore` do the same). The sweep bounds memory when `maxKeys` is `Infinity`.

### Q23. What counts as use for LRU?

- **Adopted:** every call that is not rejected up front: a fresh or stale hit, a join, a new call.
  `status`, `delete` and `size` do not.
- Why: LRU should follow traffic; inspecting the cache must not change what it evicts.

### Q24. What do `delete(...args)` and `clear()` do?

- Options for an entry in flight: (a) forget it: its waiters still get the result, which is not
  stored; (b) abort the call and reject its waiters.
- **Adopted: (a).** `delete` forgets the key's entry (value and call in flight); the next call
  starts afresh. A call in flight with no waiter left (a background refresh) is aborted with
  `AbortError`, since nobody would get its result. `clear()` does this for every key.
- Why: like `pMemoizeClear` (later calls start fresh, running ones are not cancelled); aborting
  callers would turn invalidation into cancellation.

### Q25. Is there a way to inspect a key?

- Options: (a) `status(...args)` returning `'fresh' | 'stale' | 'pending' | undefined`; (b) a
  boolean `has(...args)`; (c) nothing.
- **Adopted: (a).** `'pending'` means a call would join the call in flight; a key with a stale
  value and a refresh in flight is `'stale'`. It does not touch LRU and does not call `fn`.
- Why: the observer (Q33) needs to know whether a call will be a hit, stale, a join or a miss
  without hooks inside `memoizeAsync`, and apps can use it for loading states. (b) loses the
  distinction.

### Q26. What does `size` count?

- **Adopted:** live entries: fresh, stale and in flight, after a sweep of expired ones.
- Why: same meaning as the keyed limiter's `size` (ADR 22).

### Q27. Which clock does it use?

- **Adopted:** `clock?: Clock`, default `defaultClock`; only `clock.now()` is used.
- Why: ADR 1; with lazy expiry (Q22) the cache needs time, not timers.

### Q28. How are options validated?

- **Adopted:** at creation, `RangeError: Invalid <option>`: `ttl` and `staleWhileRevalidate` must
  be numbers ≥ 0 (`Infinity` allowed); `maxKeys` an integer ≥ 1 or `Infinity`.
- Why: same messages and timing as the keyed limiter and `dedupe`.

### Q29. What about `this`, synchronous functions and recursion?

- **Adopted:** `this` is not forwarded (as every other wrapper); a synchronous return value or
  throw of `fn` becomes the call's result or rejection; a call of the memoized function from inside
  `fn` with the same key joins itself and never settles (documented, as `p-memoize` does).
- Why: consistent with the rest of the package; detecting recursion would cost bytes for a bug.

### Q30. What should match `p-memoize`, and what should not?

- **Adopted:**

  | `p-memoize` 9                             | `memoizeAsync`                                                     |
  | ----------------------------------------- | ------------------------------------------------------------------ |
  | rejections never cached                   | same                                                               |
  | concurrent calls share one call           | same                                                               |
  | `cacheKey(args)`, default: first argument | `key(...args)`, default `JSON.stringify(args)` (Q8)                |
  | `pMemoizeClear(fn)`                       | `memoized.clear()`, plus `delete(...args)`                         |
  | `cache` (any sync or async storage)       | not offered: built-in LRU with `maxKeys`                           |
  | `shouldCache(value, ctx)`                 | not offered in 0.3.0                                               |
  | `pMemoizeDecorator()`                     | not offered                                                        |
  | no expiry (bring an expiring cache)       | `ttl`, `staleWhileRevalidate`                                      |
  | no `AbortSignal`                          | per-caller signals; the shared call is cancelled when nobody waits |

- Why: the maintainer's feature list covers what `p-memoize` lacks; pluggable async storage
  would need its own design (serialization, shared in-flight state across processes) and can be
  added later without breaking. `shouldCache` and a decorator are additive and wait for demand.

### Q31. Does `dedupe` stay?

- Options: (a) keep it unchanged; (b) deprecate it in favour of `memoizeAsync`.
- **Adopted: (a).** The README explains: `dedupe` (root, 0.2 kB) joins concurrent calls and can
  keep results for a `ttl`; `memoizeAsync` adds caller signals, stale-while-revalidate, a key
  bound and invalidation.
- Why: removing a root export is a breaking change for no gain.

### Q32. SSR and runtimes?

- **Adopted:** no Node APIs and no timers, so it runs in Node 20+, Bun, Deno, browsers and
  Workers (spec §5); smoke-tested on Node 20, Bun and Deno with the rest of the core. The README
  warns that a memoized function created at module scope on a server is shared by every request,
  so keys must include whatever separates users (or create it per request).
- Why: the common server-side mistake with module-level caches is leaking one user's data to
  another.

### Q33. Does it get an observer?

- Options: (a) `observeMemoized(memoized, observer, opts?)` in `./observe`; (b) an `onEvent`
  option on `memoizeAsync`, as `createFetch`; (c) none.
- **Adopted: (a).** It returns a drop-in memoized function (its members delegated). Each call is
  an operation with source `cache`: `start` carries `promisepilot.cache.result` (`hit`, `stale`,
  `join` or `miss`, from `status` just before the call), then one `finish` with the outcome and
  duration. No `wait` or `attempt` events, and background refreshes are not reported (no caller
  owns them). The attribute maps `status`: `'fresh'` → `hit`, `'stale'` → `stale`, `'pending'` →
  `join`, `undefined` → `miss`; a call with an already aborted signal still gets it and finishes
  `aborted` (ADR 40).
- Why: ADR 31 keeps primitives free of `onEvent` options (`createFetch` is a composite); with (b)
  every `memoizeAsync` import would carry the event model (~0.6 kB). Spans per call with a result
  attribute give hit rates in any tracing backend through `@promisepilot/otel`, unchanged.

### Q34. Which errors does `./cache` export?

- **Adopted:** `AbortError`, re-exported like `./timing` does, plus the types `MemoizeOptions`,
  `MemoizedFn` and `CacheStatus`.
- Why: callers check `instanceof AbortError` without importing the root.

### Q35. What are the size budgets?

- **Adopted** (min+gzip, typical import + whole subpath): `memoizeAsync()` ≤ 0.9 kB;
  `./cache` whole ≤ 0.95 kB; `observeMemoized()` ≤ 0.85 kB (with the event model); `./observe`
  whole raised from 2.65 kB to 2.85 kB. The root's 6.5 kB is unchanged. If an implementation
  cannot meet a budget, an ADR records the smallest honest limit (the stage-2 rule).
- Why: `p-memoize` is 0.97 kB without expiry or signals; `dedupe` plus LRU, lazy expiry, waiter
  counting and validation fits under it. `observeLimiter()` with the same event model is 860 B.

### Q36. How is it tested?

- **Adopted:**
  - unit tests on the manual clock for every row of Q12–Q29;
  - fast-check, model-based: random sequences of calls over a few keys (random outcomes and
    durations, caller signals that abort at random moments, `delete`, `clear`, clock advances)
    against a reference model. Invariants: at most one call of `fn` in flight per key; a caller
    gets a value `fn` produced for its key, from a call that settled at most `ttl +
    staleWhileRevalidate` ms ago (`ttl` when it waited for no refresh); an error only from a call
    it waited on; every caller settles exactly once; a shared signal aborts exactly when its last
    waiter left or its key was deleted while nobody waited; settled entries ≤ `maxKeys` after
    every call; no timer is ever pending on the manual clock;
  - listener leak (10 000 calls on one long-lived signal: 0 listeners left), unhandled-rejection
    guard (failed and cancelled refreshes, cancelled shared calls), memory (100 000 distinct
    keys with `maxKeys: 1000`: heap back to its start ±5 %);
  - `expectTypeOf` for the overloads, the optional trailing signal and `delete`/`status`
    argument types;
  - `promisepilot/cache` in the dist smoke test on Node 20, Bun and Deno; 100 % coverage.
- Why: the stage-2/3 test bar; the model catches interleavings unit tests miss.

### Q37. What documentation does it add?

- **Adopted:** a README section "Caching async results" (with stale-while-revalidate, the server
  warning and "`dedupe` or `memoizeAsync`?"), an API entry for `promisepilot/cache`, the
  observer in the observability section, glossary terms (fresh, stale, expired,
  stale-while-revalidate, background refresh, waiter), spec §4/§5/§8/§10 (done by this pass;
  the slice records measured sizes) and a minor changeset.

## C. `@promisepilot/migrate`

### Q38. Name, location, bin, and its dependencies?

- Name, location and bin were decided in stage 3 (Q70): `@promisepilot/migrate` in
  `packages/migrate`, bin `promisepilot-migrate`, run as `npx @promisepilot/migrate`.
- Options for jscodeshift: (a) a runtime `dependencies` entry; (b) bundle it into `dist`;
  (c) a peer dependency the user installs.
- **Adopted: (a) `jscodeshift ^17.4.1` as its only runtime dependency** (ADR 41).
- Principle check: spec §8 says the scoped packages have no runtime `dependencies`; that rule
  was written for libraries an app imports (an app must get one copy of the core). The codemod is
  a command run once with `npx`, never imported by an app, and spec §10 already says it is built
  on jscodeshift. (b) cannot work: jscodeshift's runner forks workers that `require` files by
  path, and Babel would be bundled into a multi-megabyte file; (c) makes `npx` fail. The spec now
  states the exception explicitly.

### Q39. How does the CLI drive jscodeshift?

- Options: (a) call the documented `jscodeshift/src/Runner` `run(transformPath, paths, options)`;
  (b) spawn the `jscodeshift` bin; (c) our own file walker calling `jscodeshift` in-process.
- **Adopted: (a).** The CLI parses its flags, then calls `run` with the path of the built
  transform (`dist/transform.cjs`), `babel: false` (the transform is plain JS) and the mapped
  options; it prints its own summary from the resolved stats.
- Why: file discovery, ignores, workers, `--dry` and `--print` already exist and are documented;
  (b) loses the stats; (c) re-implements all of it.

### Q40. One transform or one per library?

- **Adopted:** one transform module (`transform.cjs`, CommonJS so the runner's workers can
  `require` it) that runs per-library passes for `p-retry`, `p-limit`, `p-throttle` and
  `p-debounce`; `--only p-retry,p-limit` restricts the passes. A file that imports none of them
  is skipped untouched.
- Why: one walk per file; users rarely migrate one library at a time, but can.

### Q41. What does the codemod do when a mapping is not exact?

- Options: (a) rewrite only what keeps behaviour, leave everything else unchanged with a
  `// TODO(promisepilot-migrate): …` comment; (b) rewrite to the closest equivalent and warn in the
  summary; (c) skip silently.
- **Adopted: (a)** (ADR 41). A binding is converted completely or not at all: if any use of a
  `pLimit()` limiter cannot be rewritten, the whole limiter stays and the TODO goes on its
  creation.
- Why: a codemod that silently changes behaviour is worse than none; a half-converted binding
  (a `Limiter` called as a function) would fail at run time.

### Q42. Different defaults: keep the old behaviour or adopt promisepilot's?

- Options: (a) write the old defaults out explicitly; (b) adopt promisepilot's defaults and leave
  a TODO; (c) a flag choosing either.
- **Adopted: (a).** For example `pRetry(fn)` becomes `retry(fn, { retries: 10, minDelay: 1000,
  maxDelay: Infinity, jitter: 'none' })`, an option the user set is kept as set, and
  `pDebounce(fn, wait, { before: true })` becomes `{ leading: true, trailing: false }`.
- Why: follows Q41: after the codemod the program behaves the same; the user can delete the
  explicit values deliberately. The README's migration tables list the defaults.

### Q43. What do TODO comments look like?

- **Adopted:** one line comment on the statement that contains the construct:
  `// TODO(promisepilot-migrate): <what is not exact and what to do>`, with a short message from a
  fixed table (one per case, listed in the package README with the manual fix). Running the
  codemod again adds no second copy of the same comment and changes nothing else (idempotent).
- Why: greppable, attached to the code it concerns, stable text the README can document.

### Q44. How are imports handled?

- **Adopted:**
  - recognised sources: `import x from 'p-…'`, named and aliased imports, `const x =
    require('p-…')` and destructured `require` (including `{ default: x }`); `import * as`,
    dynamic `import()` and re-exports (`export … from 'p-…'`) are left with a TODO;
  - new names are imported from the root, `'promisepilot'`, as the README does, in the module
    system the file already uses (`import` or `require`), merged into an existing promisepilot
    import;
  - a name already bound in the module (`retry`, say) is imported under an alias
    (`retry as pilotRetry`);
  - the source import is removed once none of its bindings is used; type-only imports
    (`import type { Options } from 'p-retry'`, `ReturnType<typeof pLimit>`) are kept with a TODO.
- Why: the root re-exports every name the codemod emits; keeping the file's module system avoids
  touching build settings.

### Q45. How are references found?

- **Adopted:** through scope analysis: only identifiers that resolve to the import binding are
  rewritten (a shadowing local named `pRetry` is left alone).
- Why: string matching would rewrite unrelated code.

### Q46. How is `p-retry` mapped?

- **Adopted:**

  | `p-retry`                                                                                     | output                                                                                                                                                             |
  | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | `pRetry(input, opts)`                                                                         | `retry(fn, opts')`                                                                                                                                                 |
  | `makeRetriable(fn, opts)`                                                                     | `retryable(fn, opts')`                                                                                                                                             |
  | inline `input` with no parameter                                                              | unchanged                                                                                                                                                          |
  | inline `input` with one parameter `n`                                                         | the parameter becomes `{ attempt: n }` (both are 1-based)                                                                                                          |
  | any other `input` expression `f`                                                              | `({ attempt }) => f(attempt)` (evaluated per attempt, as before)                                                                                                   |
  | `retries`, `factor`, `signal`                                                                 | same name                                                                                                                                                          |
  | `minTimeout` / `maxTimeout`                                                                   | `minDelay` / `maxDelay`                                                                                                                                            |
  | missing `retries`/`minTimeout`/`maxTimeout`/`randomize`                                       | `retries: 10`, `minDelay: 1000`, `maxDelay: Infinity`, `jitter: 'none'`                                                                                            |
  | `randomize: true` / `false`                                                                   | `jitter: 'full'` / `'none'`; any other expression: TODO                                                                                                            |
  | `maxRetryTime`                                                                                | `totalTimeout` + TODO (it also aborts the running attempt and rejects with `TimeoutError`)                                                                         |
  | `shouldRetry(({ error, attemptNumber, retriesLeft }) => …)` with only those keys destructured | `(error, { attempt: attemptNumber, retriesLeft }) => …`                                                                                                            |
  | any other `shouldRetry`, `onFailedAttempt`, `shouldConsumeRetry`, `unref`                     | kept as is + TODO (the shape or timing differs, or there is no equivalent)                                                                                         |
  | options that are not an object literal, or contain a spread                                   | passed through + TODO listing the renames                                                                                                                          |
  | `throw new AbortError(x)`                                                                     | `new StopRetry(…)`: a string `x` as the message, anything else as `{ cause: x }`; + TODO (`retry` rejects with the `StopRetry`, `p-retry` with the original error) |
  | `instanceof AbortError` (p-retry's)                                                           | `instanceof StopRetry`                                                                                                                                             |

  The README's general differences (promisepilot retries non-network `TypeError`s, honours
  `Retry-After`, rejects with `RetryError` when retries run out) are printed once in the summary
  rather than as a TODO at every call.

- Why: Q41/Q42; `RetryError` and the `TypeError` rule apply to every call, so a TODO on each
  would bury the real ones.
- Implementation notes (ADR 41, amendment for issue #55): `randomize: true` also gets a TODO (p-retry
  waited 100–200 % of the delay, `'full'` waits 0–100 %); `maxDelay: 2147483647` replaces
  `Infinity` when a delay could pass `setTimeout`'s limit, which p-retry capped at; an `input`
  expression other than a name or property chain gets a TODO (it is now evaluated per attempt);
  `makeRetriable` on a method reference or a `this`-reading `function` gets a TODO.

### Q47. How is `p-limit` mapped?

- **Adopted:**

  | `p-limit`                                                                                                                      | output                                                                                   |
  | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
  | `const limit = pLimit(n)` / `pLimit({ concurrency: n })`                                                                       | `const limit = createLimiter({ concurrency: n })`                                        |
  | `rejectOnClear` option                                                                                                         | dropped (`clear()` always rejects); TODO when it was not `true` and `clearQueue` is used |
  | `limit(fn)`, `fn` an inline function with no parameters                                                                        | `limit.run(fn)`                                                                          |
  | `limit(fn, ...args)` or any other `fn`                                                                                         | `limit.run(() => fn(...args))` (so `fn` never receives the signal)                       |
  | `limit.activeCount` / `limit.pendingCount`                                                                                     | `limit.pending` / `limit.size`                                                           |
  | `limit.concurrency` (read)                                                                                                     | unchanged                                                                                |
  | `limit.concurrency = n`                                                                                                        | `limit.setConcurrency(n)` (only as an expression statement)                              |
  | `limit.clearQueue()`                                                                                                           | `limit.clear()`                                                                          |
  | `limit.map(items, mapper)`, `mapper` an identifier, member chain or inline function                                            | `Promise.all(Array.from(items, (item, index) => limit.run(() => mapper(item, index))))`  |
  | `limitFunction(fn, { concurrency })`                                                                                           | `createLimiter({ concurrency }).wrap(fn)`                                                |
  | inline `pLimit(n)(fn)`                                                                                                         | `createLimiter({ concurrency: n }).run(…)` as above                                      |
  | a limiter bound with `let` and reassigned, or used any other way (passed, returned, exported, `limit.map` with another mapper) | the whole binding stays + TODO on its creation                                           |

- Why: every row keeps behaviour: `Array.from` with a mapper is exactly `p-limit`'s own `map`, and
  `mapLimit` is not (it has its own limit). Synchronous `fn`s still work at run time
  (`limiter.run` wraps the call), though TypeScript then asks for a promise.

### Q48. How is `p-throttle` mapped?

- **Adopted:**

  | `p-throttle`                                                                    | output                                                                                                           |
  | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
  | `const throttle = pThrottle({ limit, interval })`                               | `const throttle = createLimiter({ rate: { limit, interval } })`                                                  |
  | `throttle(fn)`                                                                  | `throttle.wrap(fn)`                                                                                              |
  | inline `pThrottle(opts)(fn)`                                                    | `createLimiter({ rate: … }).wrap(fn)`                                                                            |
  | `strict` (either value)                                                         | dropped; promisepilot's window is always sliding (= `strict: true`); the non-strict difference is a summary note |
  | `signal`, `onDelay`, `weight`                                                   | binding kept + TODO (no equivalent)                                                                              |
  | options not an object literal                                                   | binding kept + TODO                                                                                              |
  | `.isEnabled`, `.queueSize`, `.abort` on a throttled function bound with `const` | TODO at the use                                                                                                  |
  | the throttle binding used any other way                                         | binding kept + TODO                                                                                              |

- Why: one `pThrottle()` instance shares its budget across functions, and one limiter shared
  through `.wrap` does exactly that.
- Implementation (issue #57, ADR 41 amendment): `strict: true` equals the sliding window only up
  to a burst of `limit + 1` calls; beyond that strict `p-throttle` also spaces queued calls
  `interval / limit` apart, so the rewrite may start them sooner (never more than `limit` per
  `interval`). The conversion stays, with the difference in the summary note. A literal `limit`
  that is not an integer ≥ 1 or a literal `interval` that is not > 0 (accepted by `p-throttle`,
  a `RangeError` in `createLimiter`) keeps the throttle with a TODO; an inline `function` that
  reads `this` is converted with a TODO.

### Q49. How is `p-debounce` mapped?

- **Adopted:**

  | `p-debounce`                                                                                        | output                                                                                                                                  |
  | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
  | `pDebounce(fn, wait)`, `fn` an inline function with fixed parameters (no default, optional or rest) | `debounceAsync(fn, wait)`                                                                                                               |
  | `pDebounce(fn, wait)`, any other `fn`                                                               | `debounceAsync(fn, wait)` + TODO (`fn` now gets an `AbortSignal` as an extra last argument; check it has no optional or rest parameter) |
  | `{ before: true }`                                                                                  | `{ leading: true, trailing: false }`                                                                                                    |
  | `{ before: false }` or no options                                                                   | nothing                                                                                                                                 |
  | `signal`                                                                                            | dropped + TODO (abort → `debounced.cancel()`)                                                                                           |
  | `pDebounce.promise(fn)`                                                                             | `dedupe(fn, { key: () => '' })`                                                                                                         |
  | `pDebounce.promise(fn, { after: true })`                                                            | kept + TODO (no equivalent)                                                                                                             |

  The summary notes that a newer invocation aborts the one still running (its callers get the
  newer result), the intended difference.

- Why: ADR 12: `debounceAsync` calls `fn(...args, signal)`; a function with an optional parameter
  would receive the signal in it, which the codemod cannot rule out for a reference.

### Q50. What about the source libraries' older major versions?

- **Adopted:** rewrites use only what is the same across majors still in use (import names,
  option names, call shapes); anything whose meaning changed between majors (the `p-retry`
  callbacks' argument) is rewritten only when its form proves the version (a destructured
  context object) and otherwise gets a TODO. The codemod does not read `package.json`.
- Why: version detection from lockfiles is fragile across npm, pnpm, yarn and monorepos.

### Q51. What are the CLI's flags?

- **Adopted:** `promisepilot-migrate [paths…]` with
  - `paths`: files or directories, default `.`;
  - `--dry` (`-d`): change nothing, report what would change;
  - `--print` (`-p`): print the transformed sources;
  - `--only <list>`: comma-separated subset of `p-retry,p-limit,p-throttle,p-debounce`;
  - `--parser <babel|ts|tsx|flow>`: force a parser (Q52);
  - `--extensions <list>`: default `js,jsx,mjs,cjs,ts,tsx,mts,cts`;
  - `--ignore-pattern <glob>` (repeatable); `node_modules` and `.gitignore`d files are always
    skipped;
  - `--run-in-band`: one process (debugging);
  - `--force`: run on a dirty git tree (Q54);
  - `--silent`: no progress lines, only the summary;
  - `--help`, `--version`.
    Parsed with `node:util` `parseArgs` (no dependency); unknown flags are a usage error.
- Why: the jscodeshift flags users know, minus the ones that do not apply (`--transform`).

### Q52. How is the parser chosen?

- **Adopted:** per file, by extension: `.ts`/`.mts`/`.cts` → `ts`, `.tsx` → `tsx`, everything
  else → `babel` (JSX and Flow syntax). `--parser` forces one for every file; under the raw
  jscodeshift CLI, the transform reads the option `promisepilotParser` for the same purpose. The
  transform parses with `j.withParser(…)` itself, so one run handles a mixed repository.
- Why: jscodeshift takes one `--parser` per run, and `ts` cannot parse JSX while `tsx` breaks
  `<T>value` casts in `.ts` files.

### Q53. Does it edit `package.json` or install packages?

- **Adopted:** no. The summary says which source packages are still imported anywhere it ran and
  prints the next steps (`npm install promisepilot`, remove the packages no longer imported, run
  the formatter and the type checker, resolve the TODOs).
- Why: package managers and workspaces differ; editing manifests is outside a source codemod.

### Q54. What protects uncommitted work?

- **Adopted:** unless `--dry`, `--print` or `--force`, the CLI refuses to run when `git status
  --porcelain` (run on the first path's directory) prints anything, and says why; outside a git
  repository it runs.
- Why: the common safety net of codemod CLIs; the user can review the diff and revert.

### Q55. What does it print, and what are the exit codes?

- **Adopted:** jscodeshift's progress lines (unless `--silent`), then a summary: files changed,
  unchanged, skipped and failed; TODOs added, by kind, with `file:line` for each (through
  `api.report`); source packages still imported; the per-library notes (Q46–Q49); next steps
  (Q53). Exit `0` when no file failed, `1` when a file failed to parse or transform, `2` on a
  usage error or a dirty tree. TODOs do not fail the run.
- Why: TODOs are the expected outcome of an inexact mapping; failures are not.

### Q56. How is the output formatted?

- **Adopted:** recast reprints only what changed; new string literals use the quote style of the
  file's first import; the summary tells the user to run their formatter.
- Why: matching every style is a formatter's job.

### Q57. What does the package export?

- **Adopted:** the bin, and `./transform` (CommonJS, with types) for use with the jscodeshift CLI
  (`npx jscodeshift -t node_modules/@promisepilot/migrate/dist/transform.cjs src`). No other API.
- Why: the transform is useful inside existing codemod pipelines; a programmatic CLI API would be
  surface nobody asked for.

### Q58. How is it tested?

- **Adopted:**
  - fixture pairs per library in `test/fixtures/<library>/<case>.input.<ext>` and
    `.output.<ext>`, run through `applyTransform` in Vitest: every table row of Q44–Q49, ESM and
    CJS, `.js`/`.ts`/`.tsx`, aliasing, shadowing, partial conversion, already migrated code;
  - idempotency: every output run again equals itself;
  - every output fixture without a TODO type-checks against the workspace `promisepilot` (a
    `tsconfig` over the output fixtures, part of `typecheck`), so generated code is valid;
  - behaviour tests for the trickiest equivalences (`limit.map`, `before: true`, the explicit
    retry defaults) run the input against the real p-* package and the output against
    promisepilot on the manual clock and compare results and timings (p-* as devDependencies);
  - the CLI's `main(argv, deps)` tested in-process with an injected runner, `git` and output, plus
    one real run in band on a temporary copy of a fixture directory;
  - 100 % coverage of `src` (the one-line bin file excluded), as the other scoped packages.
- Why: fixtures are the standard way to test codemods and document them at once; type-checking
  outputs catches invalid rewrites fixtures alone would not.

### Q59. Which runtimes?

- **Adopted:** Node ≥ 20 only (`engines`), smoke-tested on Node 20 in CI (the built bin, `--dry`
  on a fixture directory). Bun and Deno are not claimed.
- Why: a Node CLI built on jscodeshift's worker processes; `npx` implies Node.

### Q60. How does it fit the release flow?

- **Adopted:** the package lands at `0.0.0` with a minor changeset (ADR 29/38); `scripts/
  release.mjs` needs no change (it has no workspace `dependencies` or `peerDependencies`;
  `promisepilot` is a devDependency for the output type checks). No `size` script, so `pnpm -r
  size` skips it. `check:publish` runs a `check-pack.mjs` (no `workspace:` range, `README.md`,
  `LICENSE`, `dist/cli.js` starting with `#!/usr/bin/env node`, `dist/transform.cjs`), `publint`
  and `attw` on `./transform`. `Needs: maintainer`: publish `@promisepilot/migrate@0.0.0` by hand
  once the package is on `main` (`pnpm pack`, `npm publish <tgz>`), then add its trusted publisher
  (`nightlightmare/promisepilot`, workflow `release.yml`), before the version PR that makes it
  `0.1.0` lands — as was done for otel, redis and react.
- Why: same flow as every scoped package; npm cannot add a trusted publisher to a package that
  does not exist.

### Q61. What documentation does it add?

- **Adopted:** `packages/migrate/README.md` (usage, flags, what is converted, the TODO table with
  manual fixes, limits); the root README's "Migrating" section starts with
  `npx @promisepilot/migrate`; spec §8 gets the package row; a minor changeset.

## D. Reproducible comparison

### Q62. Which libraries and versions are compared?

- **Adopted:** `p-limit`, `p-queue`, `p-retry`, `p-throttle`, `p-debounce`, `bottleneck`, and
  `p-memoize` once `promisepilot/cache` exists, as devDependencies of `packages/promisepilot`
  (versions pinned by the lockfile). Every output prints the versions and the Node version.
- Why: the libraries the README's "Why" and "Migrating" sections name, plus bottleneck (spec §10).

### Q63. How do the throughput benchmarks change?

- **Adopted:** the two limiter suites of `bench/run.mjs` get a `bottleneck` case
  (`new Bottleneck({ maxConcurrent })`, `limiter.schedule(fn)`); `docs/benchmarks.md` gets a new
  results section from a run. Throughput stays out of the README table.
- Why: throughput depends on the machine and cannot be checked in CI; sizes and behaviour can.

### Q64. What is in the README comparison table?

- **Adopted:** one row per job and library (retry: `p-retry`; concurrency: `p-limit`, `p-queue`,
  `bottleneck`; rate limit: `p-throttle`, `bottleneck`; debounce: `p-debounce`; memoize:
  `p-memoize`; and promisepilot's function for each job), with columns:
  1. **Size**: min+gzip of the typical import;
  2. **AbortSignal**: whether the API takes a signal for the operation;
  3. **Abort while waiting**: an abort during a wait (queue, backoff, debounce) rejects at once
     and frees the place;
  4. **Listeners left**: abort listeners left on one long-lived signal after 10 000 operations;
  5. **Composition**: retry around a limited call, of the same family (`p-retry` + `p-limit`,
     `bottleneck`'s own retry via its `failed` event, promisepilot's `retry` + `createLimiter`):
     one abort of the outer call stops the backoff, the queued task and the running attempt.
     A cell that does not apply (no signal support) reads "—" with a footnote.
- Why: these are the spec's four axes (size, cancellation, leaks, composition), each defined as
  something a script can measure.

### Q65. How is size measured?

- **Adopted:** with `size-limit` and the same preset as the package budgets, on generated entry
  files (`import x from 'p-limit'; console.log(x)`; `import { createLimiter } from
  'promisepilot/limiter'` for ours, from the built `dist`).
- Why: identical method for every library; the trial (facts) showed `import: "{ default }"`
  does not work for default exports.

### Q66. How are cancellation and leaks measured?

- **Adopted:** small scenario functions per library in `bench/compare/`, each run on real timers
  with short delays: "abort while waiting" queues a task behind a running one (concurrency 1) or
  aborts during a retry backoff or a debounce wait, and passes when the aborted promise rejects
  before the blocking work finishes and the next task still runs; "listeners left" counts
  `addEventListener('abort')` minus `removeEventListener('abort')` on one signal across 10 000
  operations (the spec §6.3 method).
- Why: the same definitions as our own leak tests, applied to everyone.

### Q67. How do the numbers get into the README, and how do they stay true?

- Options: (a) the script rewrites the table between markers, and CI fails when it is stale;
  (b) copied by hand from a script's output; (c) only in `docs/benchmarks.md`.
- **Adopted: (a)** (ADR 42). `pnpm --filter promisepilot compare` measures and prints Markdown;
  `--write` replaces the blocks between `<!-- comparison:start -->` and `<!-- comparison:end -->`
  in `README.md` and `docs/benchmarks.md`; `--check` exits non-zero when they differ. CI's `check`
  job runs `compare --check` after the build.
- Why: every column is deterministic for a lockfile, so a stale table can be a CI failure; a
  dependency update that changes a size then shows up in its own PR.

### Q68. How is the comparison kept fair?

- **Adopted:** only measured cells; each column's footnote links the scenario code; competitors
  are measured at their latest versions with their documented API; where a competitor does well
  (most p-* leave no listeners), the table shows it. The README's "Why" is reworded to match the
  measurements (it may not say others leak unless the table shows one does). Bottleneck is
  measured as `bottleneck` (its default entry) and `bottleneck/light`.
- Why: a comparison table that overclaims costs more trust than it wins.

### Q69. What documentation does it change?

- **Adopted:** `docs/benchmarks.md` (new bottleneck results; the generated comparison with
  method and versions), the README table and a shorter "Benchmarks" paragraph, spec §6.5, ADR 42.
  No changeset (nothing published changes until the next core release ships the README).

## E. Slices

### Q70. How is the work split?

- **Adopted:** ten drafts in `.scratch/stage-4/`:
  1. `01-cache-memoize-async`: `promisepilot/cache` (core minor).
  2. `02-observe-memoized`: `observeMemoized` (depends on 01).
  3. `03-migrate-package-cli`: package, CLI, shared transform helpers, `p-debounce` pass.
  4. `04-migrate-p-retry`, 5. `05-migrate-p-limit`, 6. `06-migrate-p-throttle` (each depends
     on 03 only, whose helpers classify a binding's uses; they run in parallel).
  5. `07-migrate-first-publish`: `Needs: maintainer` (depends on 03).
  6. `08-bench-bottleneck`: throughput with bottleneck (independent).
  7. `09-comparison-table`: compare script, README table, CI check (independent).
  8. `10-comparison-memoize-row`: the `p-memoize` row (depends on 01 and 09).
- Why: 01, 03, 08 and 09 can start at once; every draft is one PR-sized feature.

### Q71. What needs the maintainer?

- **Adopted:** the first publish of `@promisepilot/migrate@0.0.0` and its trusted publisher
  (draft 07); cutting the core `0.3.0` version PR after 01 and 02 land; nothing else (no new
  secrets, accounts or scopes).
