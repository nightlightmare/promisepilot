import type { Clock } from '../core/clock'
import { toAbortError } from '../core/errors'
import { delay, fail } from '../core/range'
import { onAbort, throwIfAborted } from '../core/signals'

export interface BatchOptions<K> {
  /** Most distinct keys in one batch: an integer ≥ 1 or `Infinity`. A full batch dispatches at once. Default 100. */
  maxSize?: number
  /**
   * How long a batch collects calls, in ms from its first call (finite, ≥ 0). Default `0`: the
   * batch dispatches on the next macrotask, like DataLoader.
   */
  maxWait?: number
  /** Identity of a key for dedupe within a batch. Default: the key itself (SameValueZero). */
  key?: (k: K) => unknown
  /** Timer source for `maxWait`, for tests. Default: the global timers. */
  clock?: Clock
}

/** Function returned by `batch`: loads one key through the next batch. */
export type BatchedFn<K, V> = ((key: K, opts?: { signal?: AbortSignal }) => Promise<V>) & {
  /** Dispatches the pending batch now, if there is one. */
  flush(): void
}

// One caller of a key: its promise's settle functions and the dispose of its abort listener.
type Caller = [resolve: (value: unknown) => void, reject: (error: unknown) => void, off: () => void]

interface Batch<K> {
  /** Distinct keys by identity: the key that is sent and the callers waiting for it. */
  m: Map<unknown, [K, Set<Caller>]>
  /** Callers that have not aborted. */
  n: number
  /** The `maxWait` timer. */
  t: unknown
  /** The signal of `loadMany`, from dispatch on. */
  c?: AbortController
}

/**
 * Collects the keys of calls made within `maxWait` ms (up to `maxSize` distinct keys) and loads
 * them with one call of `loadMany`. Identical keys in a batch are sent once and share the result.
 * `loadMany` returns values aligned with `keys`, or a `Map` from key to value; an `Error` in place
 * of a value rejects the callers of that key only.
 */
export function batch<K, V>(
  loadMany: (
    keys: K[],
    signal: AbortSignal,
  ) => Promise<ReadonlyArray<V | Error> | ReadonlyMap<K, V | Error>>,
  opts: BatchOptions<K> = {},
): BatchedFn<K, V> {
  // Only the timers of `clock` are used, so the default is the global object itself.
  const { key = (k: K): unknown => k, clock = globalThis as unknown as Clock, maxSize = 100 } = opts
  if (!(maxSize >= 1 && (maxSize % 1 == 0 || maxSize == Infinity))) fail('maxSize')
  const maxWait = delay(opts.maxWait ?? 0, 'maxWait')
  // The batch that is collecting calls.
  let cur: Batch<K> | undefined

  const flush = () => {
    const b = cur
    if (b) {
      cur = undefined
      clock.clearTimeout(b.t)
      const slots = [...b.m.values()]
      const keys = slots.map((s) => s[0])
      // Settles the callers of every key with `get(key, index)`: an `Error` (or `ok` unset) rejects.
      const settle = (get: (k: K, i: number) => unknown, ok?: 1) =>
        slots.forEach(([k, callers], i) => {
          const value = get(k, i)
          for (const [resolve, reject, off] of callers) {
            off()
            ;(ok && !(value instanceof Error) ? resolve : reject)(value)
          }
        })
      new Promise<ReadonlyArray<V | Error> | ReadonlyMap<K, V | Error>>((r) =>
        r(loadMany(keys, (b.c = new AbortController()).signal)),
      )
        .then((res) => {
          const isArray = Array.isArray(res)
          if (isArray ? res.length != keys.length : !(res instanceof Map)) {
            throw new TypeError(
              `batch: loadMany must return a Map or an array of ${keys.length} values`,
            )
          }
          const map = res as ReadonlyMap<K, V | Error>
          settle(
            (k, i) =>
              isArray ? res[i] : map.has(k) ? map.get(k) : new Error('batch: no result for a key'),
            1,
          )
        })
        .catch((error: unknown) => settle(() => error))
    }
  }
  const load = (k: K, { signal }: { signal?: AbortSignal } = {}) =>
    new Promise<V>((resolve, reject) => {
      // An already aborted signal never joins a batch, so it never starts work.
      throwIfAborted(signal)
      const id = key(k)
      const b: Batch<K> = (cur ??= { m: new Map(), n: 0, t: clock.setTimeout(flush, maxWait) })
      let slot = b.m.get(id)
      if (!slot) b.m.set(id, (slot = [k, new Set<Caller>()]))
      const callers = slot[1]
      const caller: Caller = [
        resolve as (value: unknown) => void,
        reject,
        onAbort(signal, () => {
          const error = toAbortError(signal!)
          reject(error)
          callers.delete(caller)
          b.n--
          if (b.c) {
            // Dispatched: the batch is cancelled once none of its callers waits for it.
            if (!b.n) b.c.abort(error)
          } else if (!callers.size && b.m.delete(id) && !b.m.size) {
            // Collecting: the key leaves the batch; an empty batch is dropped with its timer.
            clock.clearTimeout(b.t)
            cur = undefined
          }
        }),
      ]
      callers.add(caller)
      b.n++
      if (b.m.size >= maxSize) flush()
    })

  return Object.assign(load, { flush })
}
