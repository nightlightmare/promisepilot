---
'promisepilot': minor
---

First release (v0.1): core primitives and retry.

- `sleep`, `withTimeout` (a task function gets a signal that aborts on timeout), `anySignal`.
- `retry` and `retryable` with exponential backoff (`full`, `equal`, `decorrelated` or no jitter), `Retry-After` support, `attemptTimeout`, `totalTimeout` and `signal`.
- `retryOn.network()`, `retryOn.status()` and `retryOn.any()` predicates.
- Typed errors: `AbortError`, `TimeoutError`, `RetryError`, `StopRetry`, `QueueClearedError`.
- Injectable `clock` and `random` for deterministic tests.
- Entry points: `promisepilot` and `promisepilot/retry`.
