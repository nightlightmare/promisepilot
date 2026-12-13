# 9. debounceAsync, throttleAsync and latest semantics the spec leaves open

- Status: accepted
- Date: 2026-12-13

## Context

Spec §4 gives the signatures of `debounceAsync`, `throttleAsync` (both return `DebouncedFn`) and
`latest`, and says that with `superseded: 'share'` "all callers get the result of the last call"
and with `'reject'` "older callers get `AbortError`". It does not say what happens to an invocation
that is still running when a newer one starts, what callers get when no invocation runs for them,
what `flush`/`pending` mean for async functions, or the `superseded` default.

## Decision

All three are built on one internal engine (`src/timing/engine.ts`); they differ only in when
they start an invocation.

- **Superseding.** Starting an invocation supersedes the one still running: its signal aborts with
  `AbortError('Superseded')` and its result or error is ignored. Its callers move to the new
  invocation (`'share'`) or reject with that `AbortError` (`'reject'`). A stale result therefore
  never resolves a caller, which is the point of the spec's search example.
- **`superseded`** defaults to `'share'`: with `'reject'`, every keystroke in the README example
  would produce a rejection the caller has to handle. With `'reject'`, a call still waiting for its
  invocation is superseded as soon as a newer call arrives and rejects at once.
- **debounceAsync**: a _burst_ is a run of calls less than `wait` ms apart. `leading` (default
  `false`) invokes on the first call of a burst; `trailing` (default `true`) invokes with the last
  call's arguments when the burst ends, only if some call is still waiting (a lone leading call
  is not repeated). `maxWait` bounds how long a waiting call waits for a trailing invocation: the
  first call that starts waiting starts the `maxWait` timer; it has no effect when `trailing` is
  `false`. `maxWait < wait` is allowed.
- **throttleAsync**: every invocation opens a _window_ of `interval` ms, and invocations start only
  when no window is open (`leading`, default `true`) or when a window ends with calls waiting
  (`trailing`, default `true`, which opens the next window). Starts are therefore always at least
  `interval` ms apart, also right after a trailing invocation, where a throttle built on debounce
  with `maxWait` can start twice in quick succession. With `leading: false`, the first call opens a window without
  invoking. `throttleAsync` always shares results (no `superseded` option, as in §4).
- **Dropped calls** (no invocation will run for them: `trailing: false`, or both edges off): with
  `'share'` they get the result of the running invocation, or of the last finished one, like
  `lodash.debounce` returns its last result; if there is none, or with `'reject'`, they reject with
  `AbortError`.
- **latest** is the engine in `'reject'` mode invoking on every call: the previous caller rejects
  with `AbortError` immediately and the previous signal aborts.
- **`cancel()`** clears the timers, rejects every waiting caller and the callers of the running
  invocation with `AbortError('Cancelled')` and aborts that invocation's signal. The function stays
  usable; the next call starts a new burst/window.
- **`flush()`** clears the timers and invokes at once if calls are waiting (even with
  `trailing: false`, since it is an explicit request). It resolves with the result of the
  invocation that is running afterwards (it joins it like a caller, so it follows supersede rules)
  and with `undefined` when nothing is waiting or running. After `flush` the next call starts a new
  burst; for `throttleAsync` the flushed invocation opens a new window.
- **`pending`** is `true` while any returned promise is unsettled: a call waits for an invocation or
  an invocation is running.
- **Extra option `clock`** on `debounceAsync` and `throttleAsync`, as in ADR 1.
- **Validation**: `wait`, `interval` and `maxWait` must be finite numbers ≥ 0, else `RangeError`.
- **Types**: the `throttleAsync` options are exported as `ThrottleOptions` (§4 writes them inline).
  The §4 signature `fn: (...args: [...A, AbortSignal]) => Promise<T>` is kept as is. TypeScript
  infers `A` only when `fn` declares the signal as its last parameter, so `(q: string) => …` does
  not compile and needs `(q: string, _signal: AbortSignal) => …`; a function with no parameters
  infers `A = unknown[]`. (Amended by ADR 12: overloads now accept functions without a signal
  parameter and infer `[]` for functions without parameters.)

## Consequences

Callers of debounced/throttled functions only ever see the latest invocation's result or an
`AbortError`. Functions that ignore their signal keep running after being superseded, but their
results are discarded.
