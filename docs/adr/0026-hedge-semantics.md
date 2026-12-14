# 26. Hedged request semantics the issue leaves open

- Status: accepted
- Date: 2026-12-14

## Context

Issue #18 fixes the `hedge(fn, { delay, maxHedges, signal, clock })` and `hedged(fn, opts)` API
and its rules (spec §10): start the primary, start a hedge after every `delay` while it has not
settled (up to `maxHedges`), the first success wins and every other attempt is aborted, a failed
attempt does not stop the others, all failing rejects with the primary's error, and a percentile
delay in `hedged` comes from a ring buffer of `window` latencies of successful attempts, with
`initial` until `window / 5` exist. It does not say what happens when every started attempt has
failed but hedges are still to come, whether attempts share a signal, what losers are aborted
with, how a percentile is computed or when it is read, what `hedge` does with a percentile delay,
what is valid, or how cancellation and late outcomes behave.

## Decision

- **One signal per attempt.** Every attempt gets its own `AbortController`. Losers are aborted, the
  winner's signal never is, not even when the caller's `signal` aborts after the call settled: a
  `fetch` that won keeps its response body readable.
- **Losers** still running when an attempt succeeds are aborted with
  `AbortError('Another attempt won')`. Attempts that already failed are not aborted again.
- **Hedge timing.** Hedge `k` is scheduled `delay` ms after hedge `k - 1` started (the primary is
  hedge 0), with one `clock.setTimeout`; `delay: 0` starts hedges on the next timer tick, never
  synchronously. Only one hedge timer exists at a time, and none after the last hedge started.
- **Every started attempt failed.** The call rejects at once with the primary's error, and hedges
  not started yet never start. Hedging cuts tail latency; it is not a retry. A fast failure is not
  a slow request, and rejecting with the primary's error at that moment is exactly what the
  caller would have got without hedging. While any attempt is still running, failures change
  nothing and hedging continues on schedule. Compose with `retry` to retry failures.
- **Outcomes.** A synchronous throw from `fn` is a failed attempt. Once the call has settled, the
  outcomes of the other attempts are ignored and their rejections are handled, so a loser that
  rejects later never surfaces as an unhandled rejection.
- **Cancellation.** An already aborted `signal` rejects with `AbortError` (our `TimeoutError`
  reason as is) before `fn` is called: no attempt, no timer, no listener. A later abort rejects at
  once with that error, clears the hedge timer and aborts every attempt still running with the same
  error (as `withTimeout` does with its inner signal). One `abort` listener per call, removed when
  the call settles.
- **Percentile.** Nearest rank over the recorded latencies sorted ascending: the value at
  position `ceil(percentile / 100 · n)` (1-based), the smallest one for `percentile: 0`. So
  `percentile: 95` is p95 and `percentile: 100` is the maximum. With `n` samples, `initial` is used
  while `5 · n < window` (`window / 5` samples needed, at least one).
- **Latency** of a call is the winning attempt's time from its own start to its success, read with
  `clock.now()`; a call that fails or is aborted records nothing. Every `hedged` function keeps one
  ring buffer of the latest `window` latencies, shared by all its calls.
- **The delay is read when each hedge timer is set**, so the later hedges of a slow call use
  latencies recorded by calls that finished meanwhile.
- **`hedge` keeps no history**: with a percentile delay it always waits `initial`. `hedged` with a
  fixed `delay` behaves like `hedge` on every call.
- **Validation.** `delay` and `initial` are finite and ≥ 0; `maxHedges` is an integer ≥ 0 (`0` never
  hedges); `percentile` is in `[0, 100]`; `window` is an integer ≥ 1. Anything else, `NaN` included,
  is a `RangeError` (`Invalid <option>`): `hedged` throws it at creation, `hedge` rejects with it
  without calling `fn`.
- **`hedged` signatures.** Like `latest` (ADR 12), `hedged` has three overloads at the type level:
  no parameters, the spec's signature with the signal as the last parameter, and fixed parameters
  without a signal. `fn` is always called as `fn(...args, signal)`. The returned function takes no
  `signal`; wrap a `hedge` call for that.
- **`clock`.** `now()` and the timers of `clock` are used; without one, `Date.now` and the global
  timers are used directly, so `hedge` does not bundle `defaultClock`.

## Consequences

`hedge` and `hedged` are only for idempotent operations: up to `1 + maxHedges` attempts may reach
the server, and aborting a loser does not undo what it already did. The recorded latencies are
those of winners only, so slow attempts that lose are never sampled; the percentile delay
therefore leans towards fast responses and hedges somewhat more often than the true percentile of
the backend would suggest. A `maxHedges` large enough to matter should be paired with a delay well
above the median.
