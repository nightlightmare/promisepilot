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
