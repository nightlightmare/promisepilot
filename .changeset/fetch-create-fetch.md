---
'promisepilot': minor
---

Add `promisepilot/fetch`: `createFetch(opts)` returns a drop-in `fetch` with ready-made policies,
applied in the order dedupe → retry → limiter → timeout. Idempotent requests are retried by default
(`retries: 2`) on network errors, timeouts and 408, 425, 429, 500, 502, 503 and 504, honouring
`Retry-After`. A call resolves with the last response when retries run out on a status, and rejects
with `RetryError` when they run out on an error. Retried responses have their body cancelled. Also
in this release: a per-attempt `timeout` until the headers, a `limiter` (a `Runner`, or one per
request), opt-in `dedupe` of concurrent `GET`/`HEAD` calls with a response clone per caller, and
`onEvent` with HTTP attributes (never the full URL). `createFetch` is not re-exported from the root
entry.
