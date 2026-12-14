import { defaultClock, type Clock } from './core/clock'
import { TimeoutError, toAbortError } from './core/errors'
import { onAbort } from './core/signals'

type Task<T> = Promise<T> | ((signal: AbortSignal) => Promise<T>)

const noop = () => {}

/**
 * Runs `task` under an optional time limit (`ms === undefined` means none) and an optional signal.
 * Settles with the task's own result or error, or rejects as soon as the limit passes
 * (`TimeoutError`) or `signal` aborts (`AbortError`); a task function's signal aborts with it.
 */
export function guard<T>(
  task: Task<T>,
  ms: number | undefined,
  signal: AbortSignal | undefined,
  clock: Clock,
  message?: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      if (typeof task != 'function') task.catch(noop)
      return reject(toAbortError(signal))
    }
    const controller = new AbortController()
    const inner = controller.signal
    const done = () => {
      clock.clearTimeout(id)
      offOuter()
      offInner()
    }
    const offOuter = onAbort(signal, () => controller.abort(toAbortError(signal!)))
    const offInner = onAbort(inner, () => {
      done()
      reject(inner.reason)
    })
    const id =
      ms === undefined
        ? undefined
        : clock.setTimeout(() => controller.abort(new TimeoutError(message)), ms)
    new Promise<T>((r) => r(typeof task == 'function' ? task(inner) : task)).then(
      (value) => {
        done()
        resolve(value)
      },
      (error: unknown) => {
        done()
        reject(error)
      },
    )
  })
}

/**
 * Rejects with `TimeoutError` if `task` doesn't settle within `ms`.
 * When `task` is a function it receives a signal that aborts on timeout or when `opts.signal`
 * aborts, so the operation is actually cancelled. The task's own error is rethrown unwrapped.
 */
export function withTimeout<T>(
  task: Task<T>,
  ms: number,
  opts: { signal?: AbortSignal; message?: string; clock?: Clock } = {},
): Promise<T> {
  return guard(task, ms, opts.signal, opts.clock ?? defaultClock, opts.message)
}
