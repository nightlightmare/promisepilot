# 39. memoizeAsync: caller signals, stale-while-revalidate and a bounded cache without timers

- Status: accepted
- Date: 2026-12-15
- Design: `docs/design/stage-4.md` Q3–Q32
- Amended by: ADR 43 (`maxKeys` applies when a call settles; recency; details)

## Context

Core `0.3.0` adds `promisepilot/cache` with `memoizeAsync(fn, opts)`: TTL, stale-while-revalidate,
deduplication of concurrent calls per key, errors never cached, a bounded key count with LRU,
`AbortSignal`-first callers, a `key` function, `delete`/`clear` and an injectable `clock`. The
package's only cache so far is `dedupe`'s `ttl` (ADR 10), which has no caller signals, no bound
and one timer per cached result. `p-memoize` 9 has a pluggable (possibly async) storage, a
first-argument default key, `shouldCache` and a decorator, but no expiry, no signals and no bound.

## Decision

- **Signature.** `memoizeAsync(fn, { key?, ttl?, staleWhileRevalidate?, maxKeys?, clock? })`.
  `fn` gets a shared `AbortSignal` as its last argument (the `debounceAsync` convention, with
  ADR 12's three overloads). The memoized function takes `fn`'s arguments and an optional
  trailing caller signal, `(...args: [...A, signal?: AbortSignal]) => Promise<T>`, so it keeps
  `fn`'s shape and composes with `latest` and `debounceAsync`, which pass their own signals. The
  trailing argument is the caller's signal when it is `instanceof AbortSignal`; it is never part
  of the key. Members: `delete(...args)`, `clear()`, `status(...args)`, `size`.
- **Key.** `key(...args)` may return any `Map` key (SameValueZero); default `JSON.stringify(args)`
  as `dedupe`. A key that cannot be computed rejects the call.
- **States.** A successful result is _fresh_ for `ttl` ms after its call settled (default
  `Infinity`), _stale_ for the next `staleWhileRevalidate` ms (default `0`) and _expired_ after.
  Fresh: resolve, no call. Stale: resolve with the stale value at once and start one _background
  refresh_ unless a call for the key is in flight. In flight without a usable value: join it.
  Missing or expired: call `fn`.
- **Waiters.** Callers of one in-flight call are its waiters. A caller whose signal aborts
  rejects at once with `AbortError` and its listener is removed; the call is cancelled (shared
  signal aborted with that last caller's `AbortError`, entry dropped, late result ignored) only
  when no waiter is left. A caller without a signal never leaves; a background refresh counts as
  a waiter that never leaves. An already aborted signal rejects before anything else (no call, no
  join, no LRU touch), even on a fresh value.
- **Errors are never cached.** Every waiter rejects with the error and the key is released at
  once. A failed background refresh is swallowed; the stale value stays until its own expiry and
  the next stale call may refresh again.
- **Bound.** `maxKeys` (default 1000, an integer ≥ 1 or `Infinity`): when a new key would exceed
  it, settled entries are dropped least recently used first. Entries with a call in flight are
  never dropped, as busy keys in the keyed limiter (ADR 22), so `size` may exceed `maxKeys`. Every
  call that is not rejected up front counts as use; `status`, `delete` and `size` do not.
- **No timers.** Expiry is lazy: an entry is checked when its key is used, and a call sweeps
  expired entries at most once per `ttl + staleWhileRevalidate` ms. `size` sweeps before
  counting. Only `clock.now()` is used. The keyed limiter's semantics are shared; its code is not
  (it is fused with `onIdle` watching, and `createKeyedLimiter()` has 50 B of budget left).
- **Invalidation.** `delete(...args)` forgets the key's value and call in flight: waiters still
  get the result, which is not stored, and the next call starts afresh; an in-flight call nobody
  waits for (a background refresh) is aborted with `AbortError`. `clear()` does it for every key.
- **`status(...args)`** returns `'fresh'`, `'stale'` (also while its refresh is in flight),
  `'pending'` (a call would join) or `undefined`, without touching LRU or calling `fn`.
- Options are validated at creation (`RangeError: Invalid <option>`). `this` is not forwarded.
  `dedupe` stays as it is.

## Consequences

Caches built with `memoizeAsync` keep nothing alive and need no timer mocking in tests. A shared
call may run on after one caller aborted, by design; its result is discarded only when nobody is
left. Refresh failures are invisible unless `fn` reports them. Not offered in `0.3.0`, and
addable without breaking: pluggable or async storage, `shouldCache`, a decorator. A signal from
another realm is treated as an ordinary argument.
