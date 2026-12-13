---
'promisepilot': minor
---

Add the circuit breaker (stage 2).

- `createBreaker({ failureThreshold, resetTimeout, halfOpenMax, isFailure, clock })` with `run`, `wrap`, `state`, `subscribe` and `reset`. It opens after `failureThreshold` consecutive failures (default 5), rejects calls at once with `BreakerOpenError` for `resetTimeout` ms (default 30 000), then lets `halfOpenMax` trial calls through (default 1): all succeed → closed, any fails → open again.
- By default every error except an `AbortError` counts as a failure; errors `isFailure` rejects are neutral.
- `subscribe(cb)` reports state changes; a throwing listener does not affect the others.
- `BreakerOpenError.retryAfter` is the time in ms until half-open, and `retry` waits for it by default (capped by `maxDelay`), so `retryable(breaker.wrap(fn))` does not hammer an open breaker.
- New entry point: `promisepilot/breaker`; the root re-exports it.
