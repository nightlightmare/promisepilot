---
'promisepilot': minor
---

Add the per-key limiter (stage 2).

- `createKeyedLimiter({ ...limiterOptions, maxKeys, idleTimeout })` with `run(key, fn, { priority, signal })`, `get(key)`, `delete(key)` and `size`. Every key gets its own limiter with the same options, created on demand, with its own rate state (a `tokenBucket` spec gives every key its own bucket).
- Only idle keys (nothing queued or running) are dropped: after `idleTimeout` ms (default 60 000) and, least recently used first, when there are more than `maxKeys` (default 1000). A busy key is never dropped, so `size` can exceed `maxKeys` until keys become idle.
- Expired keys are dropped at the next call, never by a timer: an idle keyed limiter holds no timer and does not keep the process alive.
- `delete(key)` rejects the key's queued tasks with `QueueClearedError` and forgets the key. An already aborted signal rejects with `AbortError` without creating the key.
- There is no limit across keys built in; the README shows nesting a shared `createLimiter`.
- New exports from `promisepilot/limiter` and the root: `createKeyedLimiter` and the `KeyedLimiter` and `KeyedLimiterOptions` types.
