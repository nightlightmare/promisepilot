---
'promisepilot': minor
---

Add the timing helpers (v0.3).

- `debounceAsync(fn, wait, { leading, trailing, maxWait, superseded, clock })` with `cancel()`, `flush()` and `pending`. A newer invocation aborts the one still running, so a stale result never resolves a caller; superseded callers share the newer result (`'share'`, default) or reject with `AbortError` (`'reject'`).
- `throttleAsync(fn, interval, { leading, trailing, clock })`: invocations start at least `interval` ms apart.
- `latest(fn)`: every call aborts the previous one, like `switchMap`.
- `dedupe(fn, { key, ttl, clock })`: concurrent identical calls share one call; successful results can be reused for `ttl` ms; errors are never cached.
- The wrapped function of `debounceAsync`, `throttleAsync` and `latest` gets an `AbortSignal` as its last argument.
- New entry point: `promisepilot/timing`.
