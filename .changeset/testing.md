---
'promisepilot': minor
---

Add the testing helpers (v0.4).

- `createManualClock({ now })` returns a `Clock` to pass as the `clock` option: `await clock.advance(ms)` fires due timers in order and lets promise callbacks run between them, `await clock.runAll()` runs every pending timer, `clock.timers` counts what is left.
- New entry point: `promisepilot/testing` (not re-exported from the root).
- `retry` adds much less overhead when no `attemptTimeout`, `totalTimeout` or `signal` is set: about 0.7 µs per successful call instead of 3.3 µs.
- The README has a migration guide from `p-retry`, `p-limit`, `p-queue`, `p-debounce` and `p-throttle`.
