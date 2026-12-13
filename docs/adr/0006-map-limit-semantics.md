# 6. mapLimit semantics the spec leaves open

- Status: accepted
- Date: 2026-12-13

## Context

Spec §4 gives `mapLimit(items, limit, fn, { signal, stopOnError })` for `Iterable` and
`AsyncIterable`, without defaults or failure behaviour.

## Decision

- **Pulling**: items are pulled lazily, one `next()` at a time, only while fewer than `limit` calls
  run. Item values are passed to `fn` as they are (not awaited). Results keep input order.
- **`limit`**: an integer ≥ 1 or `Infinity`; anything else rejects with `RangeError`.
- **`stopOnError`** defaults to `true` (like `p-map`): the first error from `fn` or from the
  iterator rejects the result with that error, aborts the signal of running calls (reason: that
  error), stops pulling and closes the iterator with `return()` (an error from `return()` is
  ignored). Later results and errors are dropped.
- **`stopOnError: false`**: every item is processed; if any call failed the result rejects with an
  `AggregateError` whose `errors` are in input order. An iterator error still stops at once.
- **`signal`**: aborting rejects with `AbortError` (`cause` is `signal.reason`, see ADR 3), aborts
  running calls with `signal.reason` and closes the iterator. An already aborted signal rejects
  before the iterator is even created.
- `mapLimit` is a standalone pump, not built on `createLimiter`, so it stays small and never
  queues more than one pulled item.

## Consequences

Large or infinite iterables are safe to map, and a failure or abort cancels outstanding work
instead of leaving it running unobserved.
