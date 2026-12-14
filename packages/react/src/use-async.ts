import { useEffect, useState } from 'react'

/** `idle` until the first `run`; `pending` from `run` until the invocation settles. */
export type AsyncStatus = 'idle' | 'pending' | 'success' | 'error'

/** The state both hooks render. */
export interface AsyncState<T> {
  status: AsyncStatus
  /** Result of the last successful invocation; kept on failure, `undefined` before the first. */
  data: T | undefined
  /** Error of the last failed invocation; cleared on success. Never an `AbortError`. */
  error: unknown
}

/** Returned by `useLatestAsync`. `run` and `cancel` keep their identity for the component's life. */
export interface UseLatestAsyncResult<A extends unknown[], T> extends AsyncState<T> {
  /** Starts an invocation with these arguments; returns nothing, the result lands in the state. */
  run: (...args: A) => void
  /** Aborts the waiting and running invocations; `status` returns to the last settled one. */
  cancel: () => void
}

/** Returned by `useDebouncedAsync`. `run`, `cancel` and `flush` keep their identity. */
export interface UseDebouncedAsyncResult<A extends unknown[], T> extends UseLatestAsyncResult<
  A,
  T
> {
  /** Invokes a waiting call now instead of at the end of the burst. */
  flush: () => void
}

/**
 * `unknown` when the parameter list `A` has a fixed length and no optional parameters, else
 * `never` (ADR 12: the signal is still passed as an extra last argument).
 */
export type FixedArgs<A extends unknown[]> = number extends A['length']
  ? never
  : A extends Required<A>
    ? unknown
    : never

/** `unknown` when `F` takes no parameters at all (not even optional or rest ones), else `never`. */
export type NoArgs<F extends () => unknown> = Parameters<F> extends [] ? unknown : never

/** The user's function as the hooks call it: arguments, then the signal. */
export type Fn = (...args: unknown[]) => Promise<unknown>

/** `debounceAsync` or `latest` around the user's function. */
type Inner = Fn & { cancel(): void; flush?(): Promise<unknown> }

interface Box extends UseDebouncedAsyncResult<unknown[], unknown> {
  /** The user's function from the last render. */
  f: Fn
  /** Creates the inner function with the options of the last render. */
  m: (f: Fn) => Inner
  /** The inner function, created by the first `run` after mount or after the options changed. */
  w: Inner | undefined
  /** Number of the last `run`; only its result may touch the state. */
  n: number
  /** Last settled status, for `cancel`. */
  s: AsyncStatus
}

const noop = () => {}

/**
 * State and stable actions around an inner function made by `make` (ADR 35). Nothing runs during
 * render: the inner function is created by the first `run`, and the effect only cancels it, on
 * unmount and when `deps` change.
 */
export function useAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  make: (f: Fn) => Inner,
  deps: unknown[],
): [AsyncState<T>, UseDebouncedAsyncResult<A, T>] {
  const [state, setState] = useState<AsyncState<unknown>>({
    status: 'idle',
    data: undefined,
    error: undefined,
  })
  const [b] = useState(() => {
    const box = { n: 0, s: 'idle' } as Box
    // Back to the last settled status, keeping data and error. Reads `s` now, not in the updater.
    const settle = () => {
      const status = box.s
      setState((x) => (x.status == 'pending' ? { ...x, status } : x))
    }
    box.run = (...args) => {
      const id = ++box.n
      const w = (box.w ??= box.m((...a) => box.f(...a)))
      setState((x) => (x.status == 'pending' ? x : { ...x, status: 'pending' }))
      w(...args).then(
        (data) => {
          if (id != box.n) return
          box.s = 'success'
          setState({ status: 'success', data, error: undefined })
        },
        (error: unknown) => {
          if (id != box.n) return
          if ((error as Error | null)?.name == 'AbortError') return settle()
          box.s = 'error'
          setState((x) => ({ ...x, status: 'error', error }))
        },
      )
    }
    box.cancel = () => {
      box.n++
      box.w?.cancel()
      settle()
    }
    box.flush = () => {
      box.w?.flush?.().catch(noop)
    }
    return box
  })
  b.f = fn as Fn
  b.m = make
  useEffect(
    () => () => {
      b.cancel()
      b.w = undefined
    },
    // oxlint-disable-next-line exhaustive-deps -- the caller lists the options
    deps,
  )
  return [state, b] as never
}
