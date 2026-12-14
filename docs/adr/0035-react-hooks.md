# 35. React hooks: useDebouncedAsync and useLatestAsync return state

- Status: accepted
- Date: 2026-12-14

## Context

The roadmap plans `@promisepilot/react` with `useDebouncedAsync` and `useLatest`, aborting on
unmount. `useLatest(value)` is already a common hook name (react-use and others) for "a ref to the
latest value". `debounceAsync` and `latest` reject superseded and cancelled callers with
`AbortError` (ADR 9), so a hook that returns the wrapped function turns every supersede and every
unmount into a rejection each call site must catch, or an unhandled rejection.

## Decision

- The hooks are `useDebouncedAsync(fn, wait, { leading, trailing, maxWait, clock })` (`clock` is
  passed to `debounceAsync`, for tests) and
  `useLatestAsync(fn)`.
- They return state plus actions: `{ status, data, error, run, cancel }` (and `flush` for the
  debounced one), with `status` `'idle' | 'pending' | 'success' | 'error'`. `run(...args)` returns
  nothing. Superseded, cancelled and unmounted invocations never update state, and an
  `AbortError` is never stored.
- `run` sets `pending` at once; success sets `data` and clears `error`; failure sets `error` and
  keeps the last `data`; `cancel()` aborts and returns to the last settled status.
- `run`, `cancel` and `flush` are stable; `fn` is read from a ref at invocation. Changing `wait` or
  an option recreates the inner function (cancelling the old one). Unmount cancels; StrictMode's
  second mount recreates it.
- The bundle starts with `'use client'`; nothing runs during render. Peers: `react >=18` and
  `promisepilot`.

## Consequences

Stale results cannot reach state and nothing rejects unhandled. Users who need a promise use
`debounceAsync`/`latest` directly in an effect. The names differ from the roadmap; the roadmap and
the issue are updated.
