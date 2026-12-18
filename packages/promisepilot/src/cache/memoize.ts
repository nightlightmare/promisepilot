import type { Clock } from '../core/clock'
import { AbortError, toAbortError } from '../core/errors'
import { fail } from '../core/range'
import type { FixedArgs, NoArgs } from '../timing/engine'

export interface MemoizeOptions<A extends unknown[]> {
  /** Cache key of a call: any `Map` key (SameValueZero). Default: `JSON.stringify` of the arguments. */
  key?: (...args: A) => unknown
  /** How long a successful result is fresh after its call settled, ms (`Infinity`: forever). Default `Infinity`. */
  ttl?: number
  /** How long after `ttl` a result is served stale while one background refresh runs, ms. Default `0`. */
  staleWhileRevalidate?: number
  /** Most keys kept: an integer ≥ 1 or `Infinity`. Over it, settled keys are dropped LRU first. Default 1000. */
  maxKeys?: number
  /** Time source, for tests. Only `now()` is used: no timer is ever scheduled. Default `defaultClock`. */
  clock?: Clock
}

/** State of a key: a call would get a fresh value, a stale value (and refresh it) or join a call in flight. */
export type CacheStatus = 'fresh' | 'stale' | 'pending'

/** A memoized function: `fn`'s arguments plus an optional trailing caller signal. */
export type MemoizedFn<A extends unknown[], T> = ((
  ...args: [...A, signal?: AbortSignal]
) => Promise<T>) & {
  /** Forgets the key's value and call in flight; waiters still get that call's result, which is not stored. */
  delete(...args: A): void
  /** `delete` for every key. */
  clear(): void
  /** The key's state, `undefined` when a call would call `fn`. Touches nothing. */
  status(...args: A): CacheStatus | undefined
  /** Number of live entries (fresh, stale, in flight). */
  readonly size: number
}

/** A key's value and its call in flight. An entry removed from the cache is never reused. */
interface Entry<T> {
  v?: T | undefined
  /** When the stored value's call settled; `undefined` without a value. */
  t?: number | undefined
  /** The call in flight: its controller (shared signal) and result. */
  c?: AbortController | undefined
  p?: Promise<T>
  /**
   * Waiters of the call that may still leave, plus `b`; a caller without a signal makes it
   * `Infinity`. The call is cancelled when it drops to 0.
   */
  n?: number
  /** 1 for a background refresh, a waiter that never leaves until its key is deleted; else 0. */
  b?: number
}

/**
 * Memoizes an async function. A successful result is fresh for `ttl` ms after its call settled,
 * then stale for `staleWhileRevalidate` ms (served at once while one background refresh runs),
 * then expired. Concurrent calls of a key share one call of `fn`; errors are never cached. `fn`
 * gets a shared `AbortSignal` as its last argument, aborted when every caller waiting for it has
 * aborted its own signal (the memoized function's optional last argument, never part of the key).
 * At most `maxKeys` settled keys are kept, least recently used dropped first; expiry is checked
 * lazily, so no timer is ever pending. `fn` may omit the signal parameter if it has no optional or
 * rest parameters.
 */
export function memoizeAsync<F extends () => Promise<unknown>>(
  fn: F & NoArgs<F>,
  opts?: MemoizeOptions<[]>,
): MemoizedFn<[], Awaited<ReturnType<F>>>
export function memoizeAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  opts?: MemoizeOptions<A>,
): MemoizedFn<A, T>
export function memoizeAsync<A extends unknown[], T>(
  fn: ((...args: A) => Promise<T>) & FixedArgs<A>,
  opts?: MemoizeOptions<A>,
): MemoizedFn<A, T>
export function memoizeAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  opts: MemoizeOptions<A> = {},
): MemoizedFn<A, T> {
  const {
    key = (...args: A) => JSON.stringify(args),
    ttl = Infinity,
    staleWhileRevalidate = 0,
    maxKeys = 1000,
    clock,
  } = opts
  if (!(ttl >= 0)) fail('ttl')
  if (!(staleWhileRevalidate >= 0)) fail('staleWhileRevalidate')
  if (!(maxKeys >= 1 && (maxKeys % 1 == 0 || maxKeys == Infinity))) fail('maxKeys')
  const now = clock ? () => clock.now() : Date.now
  const life = ttl + staleWhileRevalidate
  const cache = new Map<unknown, Entry<T>>()
  // Keys of settled entries (no call in flight), least recently used first: a call of a key, or
  // the end of its call, moves it to the end. Entries in flight are never in it, so trimming it
  // never scans them.
  const lru = new Set<unknown>()
  let sweepAt = 0

  /** Removes a trailing caller signal from `args` and returns it. */
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- smaller here, minified
  const strip = (args: unknown[]) =>
    args.at(-1) instanceof AbortSignal ? (args.pop() as AbortSignal) : undefined
  const keyOf = (args: unknown[]) => (strip(args), key(...(args as A)))
  /** Removes the entry. Its call in flight now belongs to its waiters: the last to leave cancels it. */
  const drop = (k: unknown, e?: Entry<T>) => {
    cache.delete(k)
    lru.delete(k)
    if (e) e.c = undefined
  }
  /** Drops entries whose value expired and that have no call in flight. */
  const sweep = (t: number) => {
    for (const [k, e] of cache) if (!e.c && !(t - e.t! < life)) drop(k)
  }
  /** `delete`: forgets the entry and aborts its call if nobody waits for it. */
  const remove = (k: unknown, e: Entry<T> | undefined) => {
    if (e) {
      if (e.c && !(e.n! -= e.b!)) e.c.abort(new AbortError())
      drop(k, e)
    }
  }

  const start = (k: unknown, e: Entry<T>, args: unknown[], b = 0) => {
    const c = (e.c = new AbortController())
    let resolve!: (value: T | PromiseLike<T>) => void
    // Set before `fn` runs: a recursive call with the same key joins this call (and never settles).
    const p = (e.p = new Promise<T>((r) => (resolve = r)))
    e.n = e.b = b
    lru.delete(k)
    const end = (ok?: 1, v?: T) => {
      if (e.c == c) {
        if (ok) {
          e.v = v
          e.t = now()
        }
        drop(k, e)
        // Kept with its new value, or a stale one when a refresh failed; otherwise released.
        if (e.t != null) {
          cache.set(k, e)
          lru.add(k)
          // Over `maxKeys` settled entries: drop them, least recently used first.
          for (const k2 of lru) {
            if (lru.size <= maxKeys) break
            drop(k2)
          }
        }
      }
    }
    p.then(
      (v) => end(1, v),
      () => end(),
    )
    resolve(new Promise<T>((r) => r(fn(...(args as A), c.signal))))
  }

  const memoized = async (...args: unknown[]): Promise<T> => {
    const signal = strip(args)
    if (signal?.aborted) throw toAbortError(signal)
    const k = key(...(args as A))
    const t = now()
    if (t > sweepAt) {
      sweepAt = t + life
      sweep(t)
    }
    const e = cache.get(k) ?? {}
    cache.set(k, e)
    if (lru.delete(k)) lru.add(k)
    const age = t - e.t!
    if (age < life) {
      if (age >= ttl && !e.c) start(k, e, args, 1)
      return e.v!
    }
    if (!e.c) start(k, e, args)
    const c = e.c!
    e.n = signal ? e.n! + 1 : Infinity
    return !signal
      ? e.p!
      : new Promise<T>((resolve, reject) => {
          const off =
            <V>(settle: (value: V) => void) =>
            (value: V) => {
              signal.removeEventListener('abort', leave)
              settle(value)
            }
          const leave = off(() => {
            const error = toAbortError(signal)
            reject(error)
            // The last waiter left: cancel the call and release its key at once.
            if (!--e.n!) {
              if (e.c == c) drop(k, e)
              c.abort(error)
            }
          })
          signal.addEventListener('abort', leave)
          e.p!.then(off(resolve), off(reject))
        })
  }

  return Object.defineProperty(
    Object.assign(memoized, {
      delete: (...args: unknown[]) => {
        const k = keyOf(args)
        remove(k, cache.get(k))
      },
      clear: () => {
        for (const [k, e] of cache) remove(k, e)
      },
      status: (...args: unknown[]): CacheStatus | undefined => {
        const e = cache.get(keyOf(args))
        const age = now() - (e?.t as number)
        return age < ttl ? 'fresh' : age < life ? 'stale' : e?.c ? 'pending' : undefined
      },
    }),
    'size',
    {
      get() {
        sweep(now())
        return cache.size
      },
    },
  ) as unknown as MemoizedFn<A, T>
}
