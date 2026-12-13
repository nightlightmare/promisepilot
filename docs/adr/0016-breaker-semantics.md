# 16. Circuit breaker semantics the issue leaves open

- Status: accepted
- Date: 2026-12-14

## Context

Issue #13 fixes the `createBreaker` API, consecutive-failure counting, the open and half-open
rules, isolated `subscribe` listeners and the `retry` integration (spec §10). It does not say when
exactly the breaker becomes half-open, what happens to calls that settle after a transition, how
errors that are not failures count, what `retryAfter` is when half-open, or what the breaker does
with `opts.signal`. `createBreaker()` must stay within 0.7 kB min+gzip.

## Decision

- **Outcomes.** A call ends in one of three ways: **success** (`fn` resolves), **failure** (`fn`
  rejects or throws and `isFailure(err)` is true) or **neutral** (`isFailure(err)` is false). By
  default every error except one named `'AbortError'` is a failure: our `AbortError` and the
  `DOMException` of an aborted `fetch` are neutral. A neutral call neither counts as a failure nor
  resets the count. A throwing `isFailure` rejects the call with its own error and counts a failure.
- **Closed.** A success resets the count of consecutive failures; reaching `failureThreshold`
  opens the breaker.
- **Open → half-open is lazy.** No timer is scheduled: the breaker becomes half-open the first time
  `state` is read or `run` is called once `resetTimeout` ms have passed since it opened. Subscribers
  are notified at that moment. This keeps no timer alive (a process can exit while a breaker is
  open) and keeps the code small. `clock` is only used for `now()`.
- **Half-open.** A call is let through as a trial while the trials let through in this half-open
  period, minus those that ended neutral, are fewer than `halfOpenMax`; succeeded trials keep their
  place, so at most `halfOpenMax` trials succeed before it closes. `halfOpenMax` successes →
  closed; any failure → open with a fresh `resetTimeout`; a neutral trial frees its place.
- **Generations.** Every transition and every `reset()` starts a new generation. Calls only count
  in the generation they started in: failures that settle after the breaker opened do not restart
  `resetTimeout`, and calls started while closed never count as trials.
- **`BreakerOpenError.retryAfter`** is the time left until half-open while open, and `0` when the
  breaker is half-open with every trial place taken (the trial outcome is unknown). `retry`'s
  default `retryAfter` returns `undefined` for `0`, so it falls back to its backoff instead of
  retrying at once. The error is matched by `name`, so `retry` does not bundle the class.
- **Signal.** `fn` gets `opts.signal` itself or, without one, a fresh signal that never aborts
  (like the limiter, ADR 5). The breaker does not react to the signal on its own: it has no wait of
  its own to interrupt, it does not reject early, and an already aborted signal does not stop `fn`
  from being called. `fn` reacts to the signal, and the `AbortError` it rejects with is neutral by
  default. An early rejection (`AbortError` at once, like `limiter.run`) costs about 130 B
  (`toAbortError` with its error classes and the listener), which does not fit the 0.7 kB budget.
  Without own listeners the breaker can never leak one.
- **`subscribe`.** Listeners are called synchronously, in subscription order, only when the state
  actually changes (`reset()` while closed clears the count silently). A throwing listener does
  not stop the others or the breaker; its error is rethrown in a microtask, like an `EventTarget`
  listener's error is reported. Subscribing the same function twice has no extra effect, like
  `addEventListener`. A listener subscribed during a notification is called from the next change
  on.
- **`reset()`** forces closed and starts a new generation; calls in flight no longer count.
- **`wrap(fn)`** returns a function with `fn`'s signature that calls `run(() => fn(...args))`.
- **Validation.** `failureThreshold` and `halfOpenMax` must be integers ≥ 1, `resetTimeout` a
  finite number ≥ 0; otherwise `createBreaker` throws `RangeError` (`Invalid <option>`).
- **`BreakerOpenError`** lives with the other error classes (`new BreakerOpenError(retryAfter)`,
  message `'Breaker is open'`) and is exported from the root and `promisepilot/breaker`.

## Consequences

A caller that needs the breaker to give up at once on abort composes it with `withTimeout` or
passes the signal on inside `fn`. Monitoring that needs the exact moment a breaker becomes
half-open has to read `state` (for example on a timer of its own).
