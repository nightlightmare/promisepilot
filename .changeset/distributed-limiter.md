---
'promisepilot': minor
---

Add a distributed rate limit (stage 3): `promisepilot/distributed`.

- `createDistributedLimiter({ store, limit, interval, prefix, failOpen, clock })` limits how often tasks start per key across every process sharing a `RateStore`: at most `limit` starts in any `interval` ms (sliding window, on the store's clock). `run(key, fn, { signal })` and `get(key)`, a `Runner` bound to the key.
- Per key, callers wait in FIFO order and only the first asks the store; a wait is one timer, and nothing is kept for keys nobody waits for. An aborted waiter leaves at once; a start recorded for an aborted head goes to the next waiter.
- Store errors reject the caller with the store's error, or run it with `failOpen: true`.
- `memoryRateStore({ clock })`: the in-memory reference store for tests and single-process use. Redis, Valkey and Upstash come with `@promisepilot/redis`.
- `RateStore` is `{ take(key, { limit, interval }): Promise<number> }`; implement it for your own backend.
- A new subpath, not re-exported from the root. Size: `createDistributedLimiter` 0.69 kB, `memoryRateStore` 0.24 kB, the whole subpath 0.87 kB min+gzip.
