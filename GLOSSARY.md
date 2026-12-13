# Glossary

- **Attempt**: one call of the function passed to `retry`. Attempts are numbered from 1.
- **Retry run**: everything one `retry` call does, from the first attempt until it settles.
  `totalTimeout` and `signal` apply to the whole run.
- **Retries**: attempts after the first one. `retries: 3` means up to 4 attempts.
- **Backoff**: the pause between attempts, growing as `minDelay * factor^(attempt-1)`, capped by `maxDelay`.
- **Jitter**: randomisation of the backoff delay. `full`: uniform in `[0, base]`; `equal`: uniform
  in `[base/2, base]`; `decorrelated`: uniform in `[minDelay, previous delay * 3]`; `none`: exactly `base`.
- **Retry-After hint**: a delay requested by the server (`Retry-After` header, seconds or HTTP-date)
  that replaces the backoff delay, still capped by `maxDelay`.
- **Attempt timeout**: time limit for one attempt (`attemptTimeout`); hitting it fails that attempt only.
- **Total timeout**: time limit for the whole retry run (`totalTimeout`), pauses included.
- **Clock**: injectable source of time and timers (`now`, `setTimeout`, `clearTimeout`).
  `defaultClock` uses `Date.now` and the global timers.
- **Dispose**: function returned by every abort subscription that removes the listener. Always
  called in `finally`, so long-lived signals never accumulate listeners.
- **Listener leak**: abort listeners left on a signal after the operation that added them settled.
- **Limiter**: queue created by `createLimiter` that bounds how many tasks run at once
  (`concurrency`) and how often they start (`rate`).
- **Task**: one function passed to `limiter.run` (or a call of a `wrap`ped function).
- **Queued task**: a task waiting to start; counted by `size`. **Running task**: started and not
  yet settled; counted by `pending`.
- **Slot**: room for one running task under `concurrency`. A task takes a slot when it starts and
  frees it when its function settles.
- **Start**: the moment a task's function is called. The rate limit counts starts.
- **Sliding window**: the rate-limit rule "at most `limit` starts in any `interval` ms", checked
  against the last `limit` start times kept in a ring buffer.
- **Shared signal**: one `AbortSignal` passed to many `run` calls. A limiter adds a single
  `abort` listener per shared signal, not one per task, and removes it when no task using it is
  queued or running.
- **Fixed window**: rate-limit rule (p-queue's `interval`) that resets the count at every
  `interval` boundary; unlike a sliding window it can allow up to `2 × limit` starts in one
  `interval` across a boundary.
- **Priority**: number given to `run`/`wrap`; higher starts first, ties start in insertion order.
- **Paused**: a limiter that starts no queued tasks until `resume()` (`pause()` or
  `autoStart: false`).
- **Empty / idle**: a limiter is empty when nothing is queued (`onEmpty`), idle when also nothing
  is running (`onIdle`).
- **Stop on error**: `mapLimit` mode (default) where the first failure rejects the result and
  cancels the rest.
