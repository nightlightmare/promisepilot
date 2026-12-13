# 18. Batching semantics the issue leaves open

- Status: accepted
- Date: 2026-12-14

## Context

Issue #14 fixes the `batch` API, the window (`maxWait`, `maxSize`), dedupe within a batch, the
result shapes (array or `Map`, `Error` per key) and the abort rules (spec §10). It does not say when
the window starts, what `maxSize` counts, what happens to an empty batch, which errors a malformed
result gives, what the batch's signal aborts with, or what an already aborted signal does.

## Decision

- **Window.** A batch starts with its first call and is dispatched `maxWait` ms later (one
  `clock.setTimeout`; `0` is the next macrotask), when it reaches `maxSize`, or on `flush()`,
  whichever comes first. Later calls do not extend the window (it is not a debounce). Calls made
  after a dispatch, including calls made by `loadMany` itself, start a new batch.
- **`maxSize`** counts distinct keys, not callers: a repeated key costs nothing. The call that adds
  the `maxSize`-th key dispatches the batch synchronously, before it returns. `maxSize` is an
  integer ≥ 1 or `Infinity` (like DataLoader's `maxBatchSize`); `maxWait` is finite and ≥ 0.
  Anything else throws `RangeError` (`Invalid <option>`) from `batch()`.
- **Identity.** `key(k)` (default: `k`) is compared with SameValueZero (a `Map`). The key sent to
  `loadMany` is the first caller's; a `Map` result is read with that key.
- **Results.**
  - An array whose length differs from `keys.length` rejects every caller of the batch with
    `TypeError('batch: loadMany must return a Map or an array of <n> values')`. A result that is
    neither an array nor a `Map` gets the same error.
  - A key missing from a `Map` result rejects its callers with
    `Error('batch: no result for a key')`; a key present with the value `undefined` resolves with
    `undefined`.
  - Any `Error` instance (subclasses included) in place of a value rejects that key's callers with
    it. Values that are not `Error`s resolve, whatever they are.
  - `loadMany` rejecting or throwing synchronously rejects every caller with its error.
  - A throwing `key` function rejects that call only; it never creates an empty batch.
- **Already aborted signal.** The call rejects at once (with `AbortError`, or our `TimeoutError`
  reason as is, like the rest of the library) before `key` runs: it never joins a batch, starts no
  timer and adds no listener. An aborted signal must never start work (as in ADR 16).
- **Abort before dispatch.** The caller rejects at once and leaves the batch; its key leaves too
  when no other caller waits for it, which frees room under `maxSize`. A batch left empty is
  dropped with its timer, so `loadMany` is never called with no keys.
- **Abort after dispatch.** The caller rejects at once; the result of its key no longer reaches it.
  The batch's signal aborts when every caller of the batch has aborted, with the `AbortError` the
  last one rejected with (as `withTimeout` aborts its inner signal). A caller without a signal
  keeps it alive.
- **Listeners.** Every caller with a signal adds one `abort` listener and removes it when it
  settles (result, error or abort). The batch adds nothing to the signal it gives `loadMany`.
- **`clock`.** Only `setTimeout` and `clearTimeout` are used; without a clock the global timers
  are used directly, so `batch` does not bundle `defaultClock`.
- **No cache across batches.** A key loaded in one batch is loaded again in the next one; compose
  with `dedupe` (with `ttl`) to cache.

## Consequences

`loadMany` sees each key at most once per batch and never an empty batch. A `loadMany` that wants
to stop work early must listen to its signal; callers who give up are already rejected and are not
kept waiting by it.
