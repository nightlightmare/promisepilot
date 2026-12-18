---
'promisepilot': minor
---

Add observeMemoized to promisepilot/observe.

- `observeMemoized(memoized, observer, { name, clock })` returns a drop-in memoized function (same `MemoizedFn` type; `delete`, `clear`, `status` and a live `size` are the original's) whose every call is an operation with `promisepilot.source: 'cache'`.
- Its `start` carries `promisepilot.cache.result`, read from `status` just before the call: `hit` (fresh), `stale` (stale value served, refresh started), `join` (call in flight) or `miss`. One `finish` follows with the outcome (`aborted` for a caller abort or an already aborted signal) and duration; there are no `wait` or `attempt` events, and background refreshes are not reported.
- Through `@promisepilot/otel` every memoized call becomes one span with the cache result attribute, so hit rates show up in any tracing backend.
- It does not import `memoizeAsync`. Size: `observeMemoized` 0.84 kB, the whole `./observe` subpath 2.76 kB min+gzip.
