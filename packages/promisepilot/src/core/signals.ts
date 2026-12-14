import { toAbortError } from './errors'

/** Throws an `AbortError` (or our `TimeoutError` reason) if `signal` is aborted. */
export const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw toAbortError(signal)
}

/**
 * Calls `cb` once when `signal` aborts. Returns `dispose`, which removes the listener;
 * call it in `finally` so long-lived signals don't accumulate listeners.
 */
export const onAbort = (signal: AbortSignal | undefined, cb: () => void): (() => void) => {
  if (!signal) return () => {}
  const dispose = () => signal.removeEventListener('abort', handler)
  const handler = () => {
    dispose()
    cb()
  }
  signal.addEventListener('abort', handler)
  return dispose
}

/**
 * Combines signals: the result aborts as soon as any input aborts, with that input's reason.
 * `undefined` inputs are ignored. Call `dispose` when done to detach from the inputs.
 */
export function anySignal(...signals: (AbortSignal | undefined)[]): {
  signal: AbortSignal
  dispose(): void
} {
  const list = signals.filter((s): s is AbortSignal => !!s)
  if (AbortSignal.any) return { signal: AbortSignal.any(list), dispose: () => {} }
  const controller = new AbortController()
  const disposers: (() => void)[] = []
  const dispose = () => {
    for (const d of disposers.splice(0)) d()
  }
  for (const s of list) {
    if (s.aborted) {
      controller.abort(s.reason)
      break
    }
    disposers.push(
      onAbort(s, () => {
        dispose()
        controller.abort(s.reason)
      }),
    )
  }
  if (controller.signal.aborted) dispose()
  return { signal: controller.signal, dispose }
}
