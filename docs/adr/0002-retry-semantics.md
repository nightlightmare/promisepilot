# 2. Retry semantics the spec leaves open

- Status: accepted
- Date: 2026-12-12

## Context

Spec §4 lists the `retry` options and errors but not how they interact.

## Decision

- **Default `shouldRetry`**: every error is retried (like `p-retry`). Use `retryOn.*` to narrow it.
- **How a run ends** (the first that applies):
  - the caller's `signal` aborts → `AbortError` (`cause` is `signal.reason`);
  - `totalTimeout` passes → `TimeoutError`, not `RetryError`;
  - `fn` throws `StopRetry` → that `StopRetry` instance, as is;
  - `shouldRetry` returns `false` → the error of that attempt, as is (like `p-retry`; see the
    amendment below);
  - retries run out → `RetryError`, `attempts` lists every failure, `cause` is the last one.
- `shouldRetry` is not called after the last attempt, nor for aborts, `totalTimeout` or `StopRetry`.
  An error thrown by `shouldRetry` or `onRetry` rejects the run with that error.
- **`AttemptContext`**: `attempt` is 1-based; `retriesLeft = retries - attempt + 1` (retries still
  possible after this attempt fails); `elapsed` is ms since `retry` was called. `fn`, `shouldRetry`
  and `onRetry` see the context of the same attempt.
- **`RetryError.attempts[].at`** is `clock.now()` when the attempt failed (epoch ms by default).
- **`attemptTimeout`** aborts the attempt's signal with a `TimeoutError`; it counts as a failed attempt
  and goes through `shouldRetry` like any other error.
- **`totalTimeout`** covers attempts and pauses; it aborts the running attempt and any pause at once.
- **Delay**: a `Retry-After` hint (from `retryAfter`, by default the `Retry-After` header of a thrown
  `Response` or of `err.response`) replaces the backoff delay and is clamped to `[0, maxDelay]`.
  Decorrelated jitter starts from `prev = minDelay` and uses the delay actually waited last time.
- A pending async `shouldRetry` is abandoned as soon as the run is aborted.
- `retryOn.network()` also matches errors named `TimeoutError` (ours and `DOMException`s from
  `AbortSignal.timeout`).

## Consequences

Callers can tell "gave up" (`RetryError`), "not retryable" (the original error), "stopped on purpose" (`StopRetry`), "cancelled"
(`AbortError`) and "out of time" (`TimeoutError`) apart with `instanceof`.

## Amendment (2026-12-13)

The first version rejected with `RetryError` when `shouldRetry` returned `false`. The maintainer
decided to follow `p-retry` instead: a declined error is rejected as is, so code that checks the
error type (`err.status === 404`, `instanceof HttpError`) works the same with or without `retry`.
`RetryError` now means only one thing: every allowed attempt failed.
