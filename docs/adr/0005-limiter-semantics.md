# 5. Limiter semantics the spec leaves open

- Status: accepted
- Date: 2026-12-13

## Context

Spec §4 lists the `Limiter` API and §5 fixes the data structures (sliding window of start times,
binary heap with FIFO tie-break), but not how priorities, aborts, `clear` and the rate window behave
in detail.

## Decision

- **Priority**: a higher number runs first; default `0`; any finite number is allowed. Equal
  priorities run in insertion order.
- **Starting**: a task starts synchronously inside `run()` when a slot is free, the limiter is not
  paused and the rate allows it. Queued tasks start as soon as a slot frees up.
- **Rate window**: a start at time `t` is allowed when fewer than `limit` starts happened in
  `(t - interval, t]`, so in every half-open window `[s, s + interval)` there are at most `limit`
  starts. Every start counts, including tasks that later fail or are aborted. When the window is
  full, one timer (`clock.setTimeout`) fires when the oldest start leaves it. `clock` is only used
  for the rate limit.
- **Abort**:
  - already aborted at `run()` → rejects with `AbortError`, never queued;
  - aborted while queued → removed from the heap at once (`size` drops), rejects with `AbortError`;
    it never held a slot, so no slot is lost;
  - aborted while running → the `run()` promise rejects with `AbortError` at once, like every wait
    in this package; the slot stays taken until `fn` itself settles, so `concurrency` bounds the
    work that is really running.
  - One abort listener per **signal** (not per task) covers both phases for every task of the
    limiter that uses it; it is added with the first such task and removed when the last one
    settles, is cleared or is aborted (no listener leaks on long-lived signals). See the amendment
    below.
- **Signal passed to `fn`**: `opts.signal` itself, or a fresh never-aborting signal when none is
  given (not a shared one, so user listeners cannot pile up on it).
- **`clear(reason)`**: rejects every queued task with `QueueClearedError` (`message: 'Queue
  cleared'`, `cause: reason`) and removes their abort listeners. Running tasks are not touched.
- **`pause`/`autoStart: false`**: no new starts until `resume()`; running tasks are not touched.
- **`onEmpty`** resolves when `size === 0`; **`onIdle`** when `size === 0 && pending === 0`. Both
  resolve at once if that already holds. A paused limiter with queued tasks is not idle.
- **`key`** in `run` options is accepted but ignored; it is reserved for per-key limits (§10).
  Removed by the 2026-12-14 amendment below.
- **Validation**: `concurrency` (options and `setConcurrency`) must be an integer ≥ 1 or
  `Infinity`; `rate.limit` an integer ≥ 1; `rate.interval` a finite number > 0. Anything else
  throws `RangeError`. Lowering `concurrency` never stops running tasks.
- The options type of `run` is exported as `RunOptions` (§4 writes it inline).

## Consequences

The §4 signatures are unchanged. Aborting reacts immediately for the caller, while the limits keep
counting the work that is actually in flight.

## Amendment (2026-12-13)

- **Shared signals.** The first version added one `abort` listener per task. With many queued tasks
  on one signal this costs O(n) memory on the signal and, in Node, O(n) per subscribe, so queueing
  20 000 tasks on one signal took seconds. The limiter now keeps a `Map<AbortSignal, Set<task>>` and
  one listener per signal. The listener stays while any task using the signal is queued **or
  running**, because a running task must still reject at once on abort. Aborting the signal rejects
  its tasks in insertion order and removes the listener.
- **Aborting a running task** is kept as decided above: the `run()` promise rejects at once, the slot
  stays taken until `fn` settles (maintainer decision).

## Amendment (2026-12-14)

- **`key` removed.** The reserved, ignored `key` option of `run` is gone (issue #15). It was never
  released, so no user breaks. Per-key limits come with `createKeyedLimiter` (§10, #16), where every
  key gets its own limiter.
- **Rate strategies.** `rate` also accepts a `RateStrategy` (ADR 20); `{ limit, interval }` keeps
  the sliding window and every rule above.
