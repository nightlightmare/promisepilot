# 24. Adaptive concurrency (AIMD) semantics the issue leaves open

- Status: accepted
- Date: 2026-12-14

## Context

Issue #17 fixes the `aimd({ min, max, initial, decrease, isOverload })` API and its TCP-like rules:
each success adds `1 / current` to the limit up to `max`; an overload error sets it to
`max(min, floor(current · decrease))` at most once per in-flight generation; other errors change
nothing; `Limiter` gets a readonly `concurrency` getter; `setConcurrency` switches an AIMD limiter
back to a fixed limit; and `aimd()` is a spec, so every limiter (every key of a keyed limiter too)
keeps its own state. It does not say how `createLimiter` hands outcomes to the strategy without
AIMD-specific branches, how fractional limits work, what a generation is exactly, what a throwing
`isOverload` does, what happens to tasks started before `setConcurrency`, or what is valid.

## Decision

- **Shape.** `ConcurrencyStrategy` is `(set) => watch`, the counterpart of `RateStrategy`
  (ADR 20). `createLimiter({ concurrency })` takes a number or a strategy; a strategy is called
  once, at limiter creation, with a `set(limit)` callback that writes the limiter's
  `concurrency`, and returns `watch(task)`. The limiter calls `watch` with the promise of every
  task when it starts and settles the caller from the promise `watch` returns, so the strategy
  sees each outcome before the slot is freed (a raised limit starts queued tasks in that same
  `drain`). `createLimiter` holds no AIMD code: one `typeof` check picks the source, as for
  `rate`. The type is exported so `aimd`'s result can be named, but the call shape is internal
  and may change.
- **Integer limit, exact increase.** The limit is always an integer. Instead of adding the fraction
  `1 / current`, the state counts successes since the limit last changed and adds 1 once they
  reach `current`. This is the same rate (+1 per full round of successes), without floating-point
  drift (`3 × 1/3` is not always `1`). `concurrency` reads this integer.
- **Generations.** Each limiter's state has a generation number, bumped by every decrease. A task
  remembers the generation it started in; an overload error decreases the limit only if the task
  started in the current generation. So every task that was in flight at a decrease (whatever it
  does later) can no longer decrease the limit, and a burst of N concurrent overload errors
  decreases it once. A task started after the decrease can decrease it again. A decrease also
  restarts the success count, so the next increase needs `current` new successes.
- **Successes always count**, including those of tasks started before the last decrease: the
  issue says each successful task adds `1 / current`, and a success is evidence that the backend
  keeps up.
- **Outcome** is the task function's own: a fulfilled promise is a success; a rejection (or a
  synchronous throw) is passed to `isOverload`. A task whose caller was aborted while it ran
  (ADR 5) still counts with whatever its function finally does. Queued tasks that are aborted or
  cleared never started and count for nothing; an already aborted signal never starts work.
- **`isOverload`** defaults to `retryOn.status(429, 503)`: the error's `status`, `statusCode` or
  `response.status` is 429 or 503. It is called for every failed task, also in an old generation,
  so its result does not depend on timing. A throwing `isOverload` counts as an overload and
  rejects the task with the thrown error, as a throwing `isFailure` does in the breaker (ADR 16).
  Task results and errors are otherwise passed through unchanged.
- **`setConcurrency(n)` on an adaptive limiter** sets the fixed limit `n` and detaches the
  strategy for good: the `set` callback stops writing, so tasks that started under AIMD and settle
  later do not change the limit. There is no way back to AIMD on that limiter; create a new one.
- **A decrease never touches running tasks.** They keep their slots; new tasks start only when
  fewer than the new limit run. `pending` can therefore exceed `concurrency` for a while.
- **Validation in `aimd()`**, before any limiter exists: `min` is an integer ≥ 1; `max` is an
  integer ≥ `min` or `Infinity`; `initial` is an integer in `[min, max]`; `decrease` is a number
  in `[0, 1)` (`0` drops straight to `min`; `1` would never decrease). Anything else, `NaN`
  included, throws `RangeError` (`Invalid <option>`). `setConcurrency` keeps validating its number.

## Consequences

AIMD costs nothing to code that does not import it, apart from the small generic hook in
`createLimiter` (ADR 25). One spec serves any number of limiters and keys: each starts at
`initial` and adapts alone, and a dropped key of a keyed limiter starts again from `initial`.
A third concurrency strategy would cost only its own code, but users cannot plug in their own
officially until the shape is declared stable. With a small backend capacity `C` the limit probes
`C + 1` and halves about once every `C/2 + … + C` successes, so a few percent of requests (more
for a small `C`) see an overload error; callers that must not fail should combine it with
`retry`.
