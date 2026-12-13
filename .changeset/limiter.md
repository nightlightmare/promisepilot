---
'promisepilot': minor
---

Add the limiter (v0.2).

- `createLimiter({ concurrency, rate, autoStart, clock })` with `run`, `wrap`, `pause`, `resume`, `clear`, `onIdle`, `onEmpty`, `size`, `pending` and `setConcurrency`.
- Sliding-window rate limit (`rate: { limit, interval }`) and priorities (higher first, FIFO on ties).
- Aborting a queued task removes it from the queue at once; `clear()` rejects queued tasks with `QueueClearedError`.
- `mapLimit(items, limit, fn, { signal, stopOnError })` for `Iterable` and `AsyncIterable` inputs.
- New entry point: `promisepilot/limiter`.
