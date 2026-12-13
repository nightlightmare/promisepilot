# 3. What cancelled operations reject with

- Status: accepted
- Date: 2026-12-12

## Context

Spec §3 promises typed errors, but a signal can be aborted with any reason
(`controller.abort()` gives a `DOMException`, users may pass strings or their own errors).

## Decision

When a `signal` aborts, operations reject with our `AbortError`, with the original `signal.reason`
as `cause`. If the reason already is our `AbortError` or `TimeoutError`, it is passed through
unchanged, so a timeout raised by an outer `withTimeout` or `totalTimeout` stays a `TimeoutError`
in nested operations. A task passed to `withTimeout` still rejects with its own error, unwrapped.

## Consequences

`err instanceof AbortError` works regardless of how the signal was aborted; the raw reason stays
reachable via `err.cause`.
