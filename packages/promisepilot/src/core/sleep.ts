import { defaultClock, type Clock } from './clock'
import { toAbortError } from './errors'
import { onAbort } from './signals'

/** Resolves after `ms`. Rejects with `AbortError` as soon as `signal` aborts, clearing the timer. */
export function sleep(
  ms: number,
  opts: { signal?: AbortSignal; clock?: Clock } = {},
): Promise<void> {
  const { signal, clock = defaultClock } = opts
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(toAbortError(signal))
    const off = onAbort(signal, () => {
      clock.clearTimeout(id)
      reject(toAbortError(signal!))
    })
    const id = clock.setTimeout(() => {
      off()
      resolve()
    }, ms)
  })
}
