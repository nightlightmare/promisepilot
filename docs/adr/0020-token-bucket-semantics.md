# 20. Rate strategies and token-bucket semantics the issue leaves open

- Status: accepted
- Date: 2026-12-14

## Context

Issue #15 fixes the `tokenBucket({ capacity, refillPerSec, initial })` API, says that a
`RateStrategy` is a spec (every limiter creates its own state from it), that each start takes one
token, that tokens refill continuously and never above `capacity`, and that a waiting task is
scheduled for the exact moment the next token is available. It also asks for a small internal
`RateStrategy` interface that the sliding window implements too, without growing `createLimiter()`
beyond 1.2 kB. It does not say what the interface looks like, when a bucket starts refilling, what
is valid, or how "exact" survives floating point.

## Decision

- **Shape.** `RateStrategy` is `(now) => take`, and `take(now)` returns `0` when a task may start
  now (and counts that start) or the ms to wait until one may. `createLimiter` calls the strategy
  once, at creation, with `clock.now()`. `rate: { limit, interval }` is turned into the same shape
  by the internal `slidingWindow`, so the limiter has a single code path (one `typeof` check picks
  the source). The type is exported so `tokenBucket`'s result can be named, but the call shape is
  documented as internal: it is not a supported extension point yet and may change (for example
  for `aimd` or the keyed limiter).
- **Only real starts take a token.** `take` is called only when a task is about to start (the
  limiter is not paused, a task is queued and a slot is free). Tasks waiting for a slot, paused
  tasks, tasks aborted before they start, cleared tasks and calls with an already aborted signal
  take no token.
- **Refill starts at limiter creation.** A limiter's bucket holds `initial` tokens when the limiter
  is created and refills from then on, whether tasks run or not. A limiter created later from the
  same spec gets a fresh bucket with `initial` tokens at its own creation.
- **Algorithm.** The bucket is stored as one number, `full`: the time it would be full again if
  nothing else started (the GCRA form of a token bucket). With `step = 1000 / refillPerSec` ms per
  token, it holds `capacity - max(0, full - now) / step` tokens, so a start is allowed from
  `full - (capacity - 1) · step` on, and a start sets `full = max(full, now) + step`. The
  `max(full, now)` is what keeps idle refill at `capacity`. Waiting is returned as
  `that time - now`, so a timer (and the manual clock) lands exactly on the time the comparison
  uses: there is no rounding gap that would need a second, tiny timer. One timer is pending at a
  time; nothing polls.
- **Validation.** `capacity` is an integer ≥ 1 (a bucket below one token never starts anything;
  `Infinity` is not a rate limit). `refillPerSec` is a number > 0 for which `1000 / refillPerSec`
  is finite and > 0 (so `Infinity`, `0`, negatives and `NaN` fail). `initial` is any number in
  `[0, capacity]`, fractions included. Anything else throws `RangeError` (`Invalid <option>`) from
  `tokenBucket()`, before any limiter is created.
- **Abort.** Waiting for a token is waiting in the queue: every rule of ADR 5 applies unchanged
  (an aborted queued task leaves at once, no listener is left behind, nothing rejects unhandled).
  When the queue empties while a token timer is pending, the timer still fires once and does
  nothing.

## Consequences

The keyed limiter (#16) can give every key its own bucket by passing the same `rate` to every
per-key `createLimiter`. The sliding window and the token bucket share one interface, so a third
strategy costs only its own code. Users cannot plug in their own strategies officially until the
shape is declared stable.
