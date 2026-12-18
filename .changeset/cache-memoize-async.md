---
'promisepilot': minor
---

Add promisepilot/cache with memoizeAsync (stage 4).

- `memoizeAsync(fn, { key, ttl, staleWhileRevalidate, maxKeys, clock })` remembers successful results per key: **fresh** for `ttl` ms after the call settled (default `Infinity`), then **stale** for `staleWhileRevalidate` ms (served at once while one background refresh runs), then expired. Concurrent calls of a key share one call; errors are never cached, and a failed refresh keeps the stale value until it expires.
- The memoized function keeps `fn`'s arguments and takes an optional trailing `AbortSignal` of the caller's own (never part of the key), so it composes with `latest` and `debounceAsync`. A caller whose signal aborts rejects with `AbortError` at once; `fn`'s shared signal aborts only when every caller waiting for it has left. An already aborted signal rejects before anything.
- At most `maxKeys` (default 1000) settled keys, least recently used dropped first; keys with a call in flight are never dropped. No timers: expiry is checked lazily, with a sweep at most once per `ttl + staleWhileRevalidate`.
- Members: `delete(...args)`, `clear()`, `status(...args)` (`'fresh' | 'stale' | 'pending' | undefined`, touches nothing) and `size`.
- A new subpath, not re-exported from the root; it also exports `AbortError` and the `MemoizeOptions`, `MemoizedFn` and `CacheStatus` types. Size: `memoizeAsync` 0.95 kB, the whole subpath 0.98 kB min+gzip.
