import { toAbortError } from '../core/errors'
import { onAbort } from '../core/signals'
import { count } from './count'

/**
 * Maps `items` through `fn` with at most `limit` calls running at once; results keep input order.
 * Items are pulled lazily, one at a time, as slots free up.
 * By default the first error rejects the result, aborts the signal of running calls and closes the
 * iterator; with `stopOnError: false` everything runs and failures reject with an `AggregateError`.
 * `signal` cancels the same way with `AbortError`.
 */
export function mapLimit<I, O>(
  items: Iterable<I> | AsyncIterable<I>,
  limit: number,
  fn: (item: I, index: number, signal: AbortSignal) => Promise<O>,
  opts: { signal?: AbortSignal; stopOnError?: boolean } = {},
): Promise<O[]> {
  const { signal, stopOnError = true } = opts
  return new Promise<O[]>((resolve, reject) => {
    count(limit, 'limit', true)
    if (signal?.aborted) return reject(toAbortError(signal))
    const controller = new AbortController()
    const results: O[] = []
    const errors: unknown[] = []
    const it: Iterator<I> | AsyncIterator<I> =
      Symbol.asyncIterator in items
        ? items[Symbol.asyncIterator]()
        : (items as Iterable<I>)[Symbol.iterator]()
    let index = 0
    let running = 0
    let pulling = false
    let exhausted = false
    let stopped = false
    const stop = (error: unknown, reason: unknown = error) => {
      if (stopped) return
      stopped = true
      off()
      controller.abort(reason)
      reject(error)
      if (!exhausted) {
        exhausted = true
        Promise.resolve()
          .then(() => it.return?.())
          .catch(() => {})
      }
    }
    const off = onAbort(signal, () => stop(toAbortError(signal!), signal!.reason))
    const pump = async () => {
      // oxlint-disable-next-line no-unmodified-loop-condition -- `stop` may run while awaiting
      while (!stopped && !exhausted && !pulling && running < limit) {
        pulling = true
        let next: IteratorResult<I>
        try {
          // oxlint-disable-next-line no-await-in-loop -- items are pulled one at a time
          next = await it.next()
        } catch (error) {
          exhausted = true
          return stop(error)
        }
        pulling = false
        if (stopped) return
        if (next.done) {
          exhausted = true
          break
        }
        const i = index++
        const item = next.value
        running++
        new Promise<O>((r) => r(fn(item, i, controller.signal)))
          .then(
            (value) => {
              results[i] = value
            },
            (error: unknown) => {
              if (stopOnError) stop(error)
              else errors[i] = error
            },
          )
          .then(() => {
            running--
            void pump()
          })
      }
      if (exhausted && !running && !stopped) {
        stopped = true
        off()
        if (errors.length)
          reject(
            new AggregateError(
              errors.filter(() => true),
              'mapLimit failed',
            ),
          )
        else resolve(results)
      }
    }
    void pump()
  })
}
