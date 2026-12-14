import { defaultClock } from '../core/clock'
import { toAbortError } from '../core/errors'
import { count, fail } from './count'
import { createLimiter, type Limiter, type LimiterOptions, type RunOptions } from './limiter'

export interface KeyedLimiterOptions extends LimiterOptions {
  /** Most keys kept: an integer ≥ 1 or `Infinity`. Over it, idle keys are dropped LRU first. Default 1000. */
  maxKeys?: number
  /** Ms after which an idle key is dropped: a number ≥ 0 or `Infinity`. Default 60 000. */
  idleTimeout?: number
}

export interface KeyedLimiter<Key = string> {
  /** Runs `fn` on `key`'s limiter (created on demand); see `Limiter.run`. */
  run<T>(key: Key, fn: (signal: AbortSignal) => Promise<T>, opts?: RunOptions): Promise<T>
  /** `key`'s limiter, created on demand. Dropping an idle key forgets the limiter and its state. */
  get(key: Key): Limiter
  /** Rejects `key`'s queued tasks with `QueueClearedError`, like `clear()`, then forgets the key. */
  delete(key: Key): void
  /** Number of live keys. */
  readonly size: number
}

interface Entry<Key> {
  k: Key
  l: Limiter
  /** Time the key was last seen idle: it became idle or `get` touched it. */
  t: number
  /** Waiting for `onIdle` (the key is busy and not in `idle`). */
  w?: boolean
}

/**
 * Gives every key its own limiter with the same options (and its own rate state). Only idle keys
 * (nothing queued or running) are dropped: least recently used first when there are more than
 * `maxKeys`, and once idle for `idleTimeout` ms. Expired keys are dropped on the next call, so no
 * timer is ever pending.
 */
export function createKeyedLimiter<Key = string>(
  opts: KeyedLimiterOptions = {},
): KeyedLimiter<Key> {
  const { maxKeys = 1000, idleTimeout = 60_000, clock = defaultClock } = opts
  count(maxKeys, 'maxKeys', true)
  if (!(idleTimeout >= 0)) fail('idleTimeout')
  // Validates the limiter options now rather than at the first key.
  createLimiter(opts)
  const keys = new Map<Key, Entry<Key>>()
  // Idle keys, least recently used first; their `t` grows in this order.
  const idle = new Set<Entry<Key>>()

  /** Drops idle keys, oldest first, while there are more than `max` keys or they have expired. */
  const tidy = (max: number) => {
    const now = clock.now()
    for (const e of idle) {
      if (keys.size <= max && now - e.t < idleTimeout) break
      idle.delete(e)
      // Busy through `get(key).run`: keep it and wait until it is idle.
      if (e.l.size || e.l.pending) watch(e)
      else keys.delete(e.k)
    }
  }
  const rest = (e: Entry<Key>) => {
    idle.delete(e)
    e.t = clock.now()
    idle.add(e)
  }
  const watch = (e: Entry<Key>) => {
    idle.delete(e)
    if (!e.w) {
      e.w = true
      void e.l.onIdle().then(() => {
        e.w = false
        // A deleted key stays forgotten; a key that got new tasks meanwhile waits again.
        if (keys.get(e.k) == e) {
          if (e.l.size || e.l.pending) watch(e)
          else {
            rest(e)
            tidy(maxKeys)
          }
        }
      })
    }
  }
  const entry = (k: Key) => {
    tidy(maxKeys)
    let e = keys.get(k)
    if (!e) {
      tidy(maxKeys - 1)
      keys.set(k, (e = { k, l: createLimiter(opts), t: 0 }))
      rest(e)
    }
    return e
  }

  return {
    run(key, fn, o) {
      const signal = o?.signal
      if (signal?.aborted) return Promise.reject(toAbortError(signal))
      const e = entry(key)
      const p = e.l.run(fn, o)
      watch(e)
      return p
    },
    get(key) {
      const e = entry(key)
      if (!e.w) rest(e)
      return e.l
    },
    delete(key) {
      const e = keys.get(key)
      if (e) {
        keys.delete(key)
        idle.delete(e)
        e.l.clear()
      }
    },
    get size() {
      tidy(maxKeys)
      return keys.size
    },
  }
}
