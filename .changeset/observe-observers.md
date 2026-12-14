---
'promisepilot': minor
---

Add `promisepilot/observe`: opt-in observers for logs, metrics and traces. `observeRetry` and
`observeHedge` return drop-in versions of `retry` and `hedge`; `observeLimiter`,
`observeKeyedLimiter` and `observeBreaker` return drop-in instances. Every call becomes an operation
that emits `start`, `wait`, `attempt` and `finish` events with flat, OpenTelemetry-compatible
attributes (`promisepilot.*`, `error.type`) and an outcome (`success`, `error`, `aborted`,
`timeout`, `rejected`). An optional `around` hook runs every attempt, for tracing contexts. The
subpath is not re-exported from the root, so the root bundle does not grow.
