---
'promisepilot': minor
---

Add hedged requests (stage 2).

- `hedge(fn, { delay, maxHedges, signal, clock })` calls `fn(signal)` and, while no attempt has succeeded, starts it again `delay` ms after the previous attempt started, up to `maxHedges` extra attempts (default 1). The first success wins and the attempts still running are aborted; the winner's signal never is.
- A failed attempt does not stop the others. Once every started attempt has failed, the call rejects with the primary's error and no further hedge starts.
- `hedged(fn, opts)` wraps a function. With `delay: { percentile, window, initial }` it records winner latencies in a ring buffer of `window` samples (default 100) shared by its calls and hedges after that percentile; until `window / 5` samples exist it uses `initial`.
- An already aborted signal never calls `fn`; an abort rejects at once and aborts every running attempt. Only for idempotent operations.
- New entry point: `promisepilot/hedge`; the root re-exports `hedge`, `hedged` and the `HedgeOptions` and `PercentileDelay` types.
