# 37. createFetch: details settled in implementation, and its size budget

- Status: accepted
- Date: 2026-12-14
- Supersedes: the `./fetch` budgets of ADR 30 (`createFetch` 2.3 kB, whole 2.3 kB)
- Amends: ADR 32 (details it left open)

## Context

ADR 32 fixes what `createFetch` does; implementing it left a few details open, and the design
estimate of ADR 30 (`createFetch` ≤ 2.3 kB including `retry`) did not count the event model. The
event model (`src/observe/emit.ts`, ADR 31) is required by `onEvent`, and `retry` plus `emit`
alone measure about 1.75 kB (ADR 36: `observeRetry` with `retry` is 1.87 kB).

## Decision

- **Budget** (min+gzip, measured at release): `import { createFetch } from 'promisepilot/fetch'`
  ≤ 3.15 kB (3.12 kB); the whole subpath ≤ 3.2 kB (3.16 kB). What it contains: `retry` with its
  timeout guard, `sleep`, backoff and `Retry-After` parsing (1.2 kB), the event model (0.55 kB),
  the network predicate, `anySignal` with its fallback, the error classes, and about 0.9 kB of
  its own: request metadata, the retry rule, settling and body cancellation, the limiter and
  timeout per attempt, and the dedupe join. To fit, `retryOn.network`'s predicate is a
  standalone export of `src/retry/predicates.ts`, so `createFetch` does not bundle
  `retryOn.status` and `retryOn.any`.
- **`shouldRetry` replaces the status and error rule, not the method rule.** With a user
  `shouldRetry`, every response that is not `ok` and every error of a request whose method is in
  `retry.methods` is offered to it. The method rule stays so that a predicate written for
  statuses (`retryOn.status(503)`) never makes a `POST` retried by accident; `POST` is opted in
  through `methods`.
- **A single attempt rejects with its own error.** When the call is not retried (`retry: false`,
  a method outside `methods`, a stream body), a network `TypeError` or a per-attempt
  `TimeoutError` rejects as is, like `fetch`; `RetryError` only reports retries that ran out. With
  retries, `retry`'s rule applies unchanged: an error on the last attempt rejects with
  `RetryError`.
- **The caller's signal** is `init.signal`, else the signal of a `Request` input.
- **Request metadata.** `RequestMeta.method` is upper case (`retry.methods` are compared upper
  case); `url` is resolved like `fetch` does (`new Request(input).url`, so relative URLs work
  where the platform has a base URL); `headers` are `init.headers`, else the `Request`'s.
- **Dedupe.** The joined call runs with a signal of its own that aborts when its last caller has.
  When it resolves, every caller but the last gets a `response.clone()` and the last gets the
  response itself, so no unread tee branch buffers the body; a response that no caller is left
  to take has its body cancelled. A joined caller's signal does not abort its body after the call
  resolved (the platform ties a body only to the signal `fetch` got); a caller that stops reading
  cancels it with `res.body.cancel()`.
- **Events.** One operation per underlying call: callers joined by dedupe add no events of their
  own. A queue wait (limiter) and a backoff wait are reported as in ADR 31. `attempt` and `finish`
  carry `http.response.status_code` when a response arrived (a thrown retryable response
  included); for this, `operation` takes an optional `result` function that adds attributes of
  the value or error of an attempt and of the operation.
- **`retry.attemptTimeout`** (part of `RetryOptions`) still works, but it sits outside the limiter
  and covers the queue wait; `timeout` is the per-attempt limit until the headers.

## Consequences

`createFetch` costs about 0.85 kB more than the design estimate; an app that already imports
`retry` pays only the fetch part. A `RetryError` means retries were spent, never "one request
failed". Users who need per-caller body aborts with dedupe pass their own signal to the stream
reader or call `body.cancel()`.
