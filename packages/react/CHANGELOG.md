# @promisepilot/react

## 0.1.0

### Minor Changes

- 87e596c: First release of `@promisepilot/react`: `useDebouncedAsync(fn, wait, { leading, trailing, maxWait, clock })`
  on `debounceAsync` and `useLatestAsync(fn)` on `latest`. Both return `{ status, data, error, run, cancel }`
  (plus `flush` for the debounced one); `run` returns nothing. `run` sets `pending` at once, a success
  sets `data` and clears `error`, a failure keeps the last `data`; superseded, cancelled and
  unmounted invocations never touch the state and an `AbortError` is never stored. `run`, `cancel`
  and `flush` are stable, `fn` is read at invocation, changing `wait` or an option cancels, and
  unmount aborts the running invocation. Both builds start with `'use client'` and nothing runs
  during render. Peers: `react >=18`, `promisepilot >=0.1.0 <1`.
