# @promisepilot/react

[![npm](https://img.shields.io/npm/v/@promisepilot/react)](https://www.npmjs.com/package/@promisepilot/react)
[![license](https://img.shields.io/npm/l/@promisepilot/react)](https://github.com/nightlightmare/promisepilot/blob/main/LICENSE)

React hooks for [promisepilot](https://github.com/nightlightmare/promisepilot#readme):
`useDebouncedAsync` and `useLatestAsync`. They render the state of an async function, keep stale
results out of it by construction, and abort the running request on unmount.

```sh
npm install @promisepilot/react promisepilot
```

React 18 or 19, `promisepilot` 0.x as a peer. ESM and CommonJS, fully typed, no dependencies; about
1.2 kB min+gzip together with the core functions they use.

## A search box

```tsx
import { useDebouncedAsync } from '@promisepilot/react'

function Search() {
  const { status, data, error, run } = useDebouncedAsync(
    (query: string, signal: AbortSignal) =>
      fetch(`/search?q=${encodeURIComponent(query)}`, { signal }).then((r) => r.json()),
    300,
  )

  return (
    <>
      <input onChange={(e) => run(e.target.value)} />
      {status === 'pending' && <Spinner />}
      {status === 'error' && <ErrorMessage error={error} />}
      <Results items={data ?? []} />
    </>
  )
}
```

Typing `abc` quickly sends one request for `abc`, 300 ms after the last keystroke. When a newer
request starts while an older one is still running, the older one is aborted and its response never
shows up. Results stay on screen while the next search loads and when it fails.

`useLatestAsync(fn)` does the same without the delay: every `run` starts `fn` at once and aborts
the previous call (like RxJS `switchMap`). Use it for tabs, selections and pagination.

```tsx
const user = useLatestAsync((id: string, signal: AbortSignal) => api.getUser(id, { signal }))
useEffect(() => user.run(userId), [userId, user.run])
```

## API

### `useDebouncedAsync(fn, wait, opts?)`

Wraps `fn` in [`debounceAsync`](https://github.com/nightlightmare/promisepilot#async-debounce-that-understands-promises).
Calls of `run` within `wait` ms of each other form a burst that leads to one invocation, by default
at its end with the last call's arguments.

- `opts.leading` (default `false`): invoke on the first call of a burst.
- `opts.trailing` (default `true`): invoke at the end of a burst.
- `opts.maxWait`: the longest a call waits for an invocation while calls keep coming, ms.
- `opts.clock`: a `Clock` passed to `debounceAsync`; in tests, `createManualClock()` from
  `promisepilot/testing`.

Returns `{ status, data, error, run, cancel, flush }`. `flush()` invokes a waiting call now
instead of at the end of the burst.

### `useLatestAsync(fn)`

Wraps `fn` in [`latest`](https://github.com/nightlightmare/promisepilot#only-the-latest-result).
Returns `{ status, data, error, run, cancel }`.

### Both

- `fn` gets the arguments of `run` and an `AbortSignal` last. The signal aborts when a newer
  invocation starts, on `cancel()`, on unmount and (for `useDebouncedAsync`) when `wait` or an
  option changes. `fn` may leave the signal parameter out if it has no optional or rest
  parameters; `run` takes `fn`'s parameters without the signal.
- `fn` is read at invocation, so an inline arrow that changes every render is fine: it does not
  restart the debounce, and the latest one runs.
- `run`, `cancel` and `flush` keep their identity for the component's life, so they can go into
  dependency arrays and `memo` props.
- `status` is `'idle' | 'pending' | 'success' | 'error'`; `data` is `T | undefined`, `error` is
  `unknown`.

## State rules

- `run(...)` sets `status: 'pending'` at once, also while the debounce is still waiting.
- A success sets `status: 'success'` and `data`, and clears `error`.
- A failure sets `status: 'error'` and `error`, and keeps the last `data`.
- Only the latest `run` can change the state. Superseded, cancelled and unmounted invocations never
  touch it, so a slow old response cannot overwrite a newer one.
- An `AbortError` is never stored: if `fn` rejects with one (its own signal, a timeout of yours
  that aborts), the state goes back as if the call was cancelled.
- `cancel()` aborts the waiting and the running invocation and returns `status` to the last settled
  one (`idle`, `success` or `error`), keeping `data` and `error`.
- Changing `wait`, `leading`, `trailing`, `maxWait` or `clock` cancels the same way and creates a
  new debounced function for the next `run`. Unmount cancels.

## Why `run` returns nothing

The core functions reject a superseded or cancelled caller with `AbortError`. In a component, every
keystroke supersedes the previous one and every unmount cancels, so a `run` that returned the
promise would turn `run(q).then(setItems)` into an unhandled rejection unless every call site
catches it, and it would make it easy to put a stale result into state by hand. The hooks keep the
promise inside and expose only the result of the latest call, so there is nothing to catch and
nothing stale to race.

## When to use the core directly

Use `debounceAsync` or `latest` from `promisepilot` when you need the promise: to await the result
in an event handler, to chain other work after it, or outside React. Create the wrapped function
once (in `useMemo`, or outside the component), call it in an effect or a handler, catch
`AbortError`, and call `.cancel()` in the effect's cleanup. For server data that should be cached,
shared between components and refetched, use a data-fetching library; these hooks only coordinate
one component's calls.

## Server rendering and React Server Components

Both builds start with `'use client'`. Nothing runs during render: no timers, no calls, so a server
render returns `idle` state. Call `run` from event handlers and effects, not during render.

## Testing

Pass a manual clock and advance it inside `act`:

```tsx
import { act, renderHook } from '@testing-library/react'
import { createManualClock } from 'promisepilot/testing'

const clock = createManualClock()
const { result } = renderHook(() => useDebouncedAsync(search, 300, { clock }))
act(() => result.current.run('abc'))
await act(() => clock.advance(300))
```

## License

MIT
