---
'promisepilot': minor
---

Add DataLoader-like batching (stage 2).

- `batch(loadMany, { maxSize, maxWait, key, clock })` returns `load(key, { signal })` with `flush()`. Calls within `maxWait` ms (default `0`: the next macrotask) are loaded with one `loadMany(keys, signal)` call, up to `maxSize` distinct keys (default 100); a full batch dispatches at once.
- Identical keys in a batch are sent once and share the result; `key` decides identity. Nothing is cached across batches (compose with `dedupe`).
- `loadMany` returns an array aligned with `keys` or a `Map`. An `Error` in place of a value rejects only that key's callers; a wrong-length array rejects the whole batch with a `TypeError`.
- An already aborted signal rejects without joining a batch. A caller aborted before dispatch leaves the batch; after dispatch it rejects at once, and the batch's signal aborts when every caller has aborted.
- New entry point: `promisepilot/batch`; the root re-exports it.
