import { AbortError } from '../core/errors'

/** A debounced or throttled function: same arguments as the wrapped one minus the signal. */
export type DebouncedFn<A extends unknown[], T> = ((...args: A) => Promise<T>) & {
  /** Rejects every waiting caller with `AbortError` and aborts the running invocation. */
  cancel(): void
  /** Runs waiting calls now; resolves with the current invocation's result, `undefined` if idle. */
  flush(): Promise<T | undefined>
  /** `true` while a call waits for an invocation or an invocation is running. */
  readonly pending: boolean
}

/**
 * `unknown` when the parameter list `A` has a fixed length and no optional parameters, else
 * `never`. A function without a signal parameter still gets the signal as an extra last argument
 * at run time, so optional and rest parameters would receive it: such functions must declare the
 * signal parameter.
 */
export type FixedArgs<A extends unknown[]> = number extends A['length']
  ? never
  : A extends Required<A>
    ? unknown
    : never

/** `unknown` when `F` takes no parameters at all (not even optional or rest ones), else `never`. */
export type NoArgs<F extends () => unknown> = Parameters<F> extends [] ? unknown : never

type Waiter<T> = [resolve: (value: T | PromiseLike<T>) => void, reject: (error: unknown) => void]

interface Run<T> {
  c: AbortController
  /** Callers waiting for this invocation's result. */
  w: Waiter<T>[]
}

/** What a scheduler can do with the calls collected since the last invocation. */
export interface Control {
  /** `true` when calls are waiting for an invocation. */
  readonly has: boolean
  /** Invokes `fn` with the last waiting call's arguments; supersedes the running invocation. */
  run(): void
  /** Settles waiting calls without invoking `fn`. */
  drop(): void
}

const reject = <T>(waiters: Waiter<T>[], error: unknown) => {
  for (const w of waiters) w[1](error)
}

/**
 * Shared core of `debounceAsync`, `throttleAsync` and `latest`. The scheduler decides when to
 * `run` or `drop` waiting calls: `onCall` after each call, `onRun` before each invocation,
 * `stop` to clear its timers on `flush` and `cancel`.
 *
 * Starting an invocation supersedes the running one: its signal aborts and its callers either
 * move to the new invocation (`share`) or reject with `AbortError`. A superseded invocation's own
 * result is ignored, so a stale result never resolves a caller.
 */
export function timed<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  share: boolean,
  onCall: (c: Control) => void,
  onRun: (c: Control) => void,
  stop: () => void,
): DebouncedFn<A, T> {
  let waiting: Waiter<T>[] = []
  let args: A | undefined
  let current: Run<T> | undefined
  /** The last invocation that finished without being superseded, for dropped calls in `share` mode. */
  let last: Promise<T> | undefined

  const take = () => {
    const w = waiting
    waiting = []
    args = undefined
    return w
  }

  const control: Control = {
    get has() {
      return !!args
    },
    run() {
      onRun(control)
      const prev = current
      const a = args!
      const run: Run<T> = (current = { c: new AbortController(), w: take() })
      if (prev) {
        const error = new AbortError('Superseded')
        prev.c.abort(error)
        if (share) run.w.push(...prev.w)
        else reject(prev.w, error)
      }
      const p = new Promise<T>((r) => r(fn(...a, run.c.signal)))
      const done = () => {
        if (current != run) return
        current = undefined
        last = p
        for (const w of run.w) w[0](p)
      }
      p.then(done, done)
    },
    drop() {
      const w = take()
      if (share && current) current.w.push(...w)
      else if (share && last) for (const x of w) x[0](last)
      else reject(w, new AbortError())
    },
  }

  const debounced = (...a: A) =>
    new Promise<T>((resolve, rej) => {
      if (!share) reject(take(), new AbortError('Superseded'))
      waiting.push([resolve, rej])
      args = a
      onCall(control)
    })

  return Object.defineProperty(
    Object.assign(debounced, {
      cancel() {
        stop()
        const error = new AbortError('Cancelled')
        reject(take(), error)
        if (current) {
          current.c.abort(error)
          reject(current.w, error)
        }
        current = last = undefined
      },
      flush() {
        stop()
        if (args) control.run()
        const run = current
        return run
          ? new Promise<T>((resolve, rej) => run.w.push([resolve, rej]))
          : Promise.resolve(undefined)
      },
    }),
    'pending',
    { get: () => !!(args || current) },
  ) as DebouncedFn<A, T>
}
