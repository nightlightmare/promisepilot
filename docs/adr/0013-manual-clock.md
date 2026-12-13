# 13. The manual clock and the ./testing subpath

- Status: accepted
- Date: 2026-12-14

## Context

Spec §10 plans `promisepilot/testing` with a manual clock for v0.4; §7 shows
`createManualClock()` and `clock.advance(1000)` but gives no signatures, and §5 sets no size
budget for the subpath. Code under test awaits between timers (a retry schedules its next pause
only after the failed attempt's promise settles), so a clock that fires timers synchronously would
leave those follow-up timers unscheduled.

## Decision

- `createManualClock({ now? }): ManualClock`. `ManualClock` extends `Clock` with:
  - `advance(ms): Promise<void>`: moves time forward by `ms`, firing every timer due on the way in
    due-time order (scheduling order on ties), with `now()` at each timer's due time. It is **async**:
    before each timer and at the end it yields one macrotask so pending promise callbacks run;
    timers they schedule fire in the same call if they are due within `ms`. §7's
    `clock.advance(1000)` is therefore written `await clock.advance(1000)` in the README.
  - `runAll(): Promise<void>`: fires every timer, including the ones they schedule, until none is
    left; time ends at the last one's due time. It rejects after 10 000 timers so a timer that
    keeps rescheduling itself fails the test instead of hanging it.
  - `timers`: number of scheduled timers, to assert that nothing was left behind.
- `now` defaults to `0`. Negative and `NaN` delays count as `0`, like the global `setTimeout`.
  `advance` rejects with `RangeError` unless `ms` is finite and ≥ 0. An error thrown by a timer
  rejects `advance`/`runAll`; time stays at that timer and later timers stay scheduled.
- The yield uses `setImmediate` when present (Node, Bun, Deno) and `setTimeout(0)` otherwise. It
  uses the real global, so the clock does not work while global fake timers are installed (it
  replaces them anyway).
- `./testing` exports `createManualClock`, `ManualClock`, `ManualClockOptions` and the `Clock` type.
  The root does **not** re-export it: test helpers stay out of production bundles and out of the
  4.5 kB package budget.
- `size-limit` budget for `./testing` as a whole: **0.5 kB** (414 B measured at v0.4). The subpath
  has one function, so its typical import is the whole subpath and there is no second entry.
- Our own tests use this clock (`test/helpers/clock.ts` delegates to it), so every timing test in
  the suite also exercises it.

## Consequences

Users test code built on promisepilot without `vi.useFakeTimers()`: they pass the clock as the
`clock` option and `await clock.advance(ms)`. Code that uses timers outside promisepilot is not
driven by it.
