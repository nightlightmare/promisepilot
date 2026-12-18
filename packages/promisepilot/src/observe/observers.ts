import type { Breaker } from '../breaker/breaker'
import type { MemoizedFn } from '../cache/memoize'
import { hedge } from '../hedge/hedge'
import type { KeyedLimiter } from '../limiter/keyed'
import type { Limiter } from '../limiter/limiter'
import { retry } from '../retry/retry'
import { operation, type ObserveOptions, type Observer, type PilotAttributes } from './emit'

/**
 * Returns a function with the signature of `retry` that emits events: every call of `fn` is an
 * attempt, every pause a `backoff` wait (reported when the next attempt starts). The caller's
 * `onRetry` still runs.
 */
export function observeRetry(observer: Observer, opts: ObserveOptions = {}): typeof retry {
  return (fn, o = {}) => {
    const op = operation(observer, opts, 'retry')
    let paused: number | undefined
    return op.end(() =>
      retry(
        (ctx) => {
          if (paused !== undefined) op.wait('backoff', paused)
          return op.attempt(() => fn(ctx), ctx.signal, ctx.attempt)
        },
        {
          ...o,
          onRetry(error, ctx) {
            // An attempt cut by `attemptTimeout` may still be running: it ends here.
            op.cut(error)
            paused = op.now()
            o.onRetry?.(error, ctx)
          },
        },
      ),
    )
  }
}

/**
 * Returns a function with the signature of `hedge` that emits events: every call of `fn` is an
 * attempt (the primary is 1); losers still running when a hedge wins end `aborted`.
 */
export function observeHedge(observer: Observer, opts: ObserveOptions = {}): typeof hedge {
  return (fn, o) => {
    const op = operation(observer, opts, 'hedge')
    return op.end(() => hedge((signal) => op.attempt(() => fn(signal), signal), o))
  }
}

type Task<T> = (signal: AbortSignal) => Promise<T>

// Runs `fn` through `call` (a queue) as one operation: a `queue` wait from the call to the start of
// `fn`, then one attempt.
const queued = <T>(
  observer: Observer,
  opts: ObserveOptions,
  source: string,
  base: PilotAttributes | undefined,
  fn: Task<T>,
  call: (task: Task<T>) => Promise<T>,
): Promise<T> => {
  const op = operation(observer, opts, source, base)
  return op.end(() =>
    call((signal) => {
      op.wait('queue')
      return op.attempt(() => fn(signal))
    }),
  )
}

// A drop-in `target` whose `own` members replace its own; every other member (getters included)
// is read from `target`, and methods are bound to it.
const delegate = <T extends object>(target: T, own: Partial<T>): T =>
  new Proxy(target, {
    get(t, k) {
      if (Object.hasOwn(own, k)) return own[k as keyof T]
      const v: unknown = Reflect.get(t, k)
      return typeof v == 'function' ? v.bind(t) : v
    },
  })

// `limiter` with `run` and `wrap` going through observed operations.
const observed = (
  limiter: Limiter,
  observer: Observer,
  opts: ObserveOptions,
  source: string,
  base?: PilotAttributes,
): Limiter => {
  const run: Limiter['run'] = (fn, o) =>
    queued(observer, opts, source, base, fn, (task) => limiter.run(task, o))
  const wrap: Limiter['wrap'] =
    (fn, o) =>
    (...args) =>
      run(() => fn(...args), o)
  return delegate(limiter, { run, wrap })
}

/**
 * Returns `limiter` as a drop-in instance whose `run` (and `wrap`) emit events: a `queue` wait from
 * the call to the start of `fn`, then one attempt. Every other member is the limiter's own.
 */
export function observeLimiter(
  limiter: Limiter,
  observer: Observer,
  opts: ObserveOptions = {},
): Limiter {
  return observed(limiter, observer, opts, 'limiter')
}

/**
 * Like `observeLimiter`, for a keyed limiter: `run` and the limiters `get(key)` returns are
 * observed. Keys are emitted (`promisepilot.key`) only through `keyAttribute`.
 */
export function observeKeyedLimiter<Key>(
  limiter: KeyedLimiter<Key>,
  observer: Observer,
  opts: ObserveOptions & { keyAttribute?: (key: Key) => string | undefined } = {},
): KeyedLimiter<Key> {
  const attrs = (key: Key) => {
    const v = opts.keyAttribute?.(key)
    return v === undefined ? undefined : { 'promisepilot.key': v }
  }
  return delegate(limiter, {
    run: (key, fn, o) =>
      queued(observer, opts, 'keyed_limiter', attrs(key), fn, (task) => limiter.run(key, task, o)),
    get: (key) => observed(limiter.get(key), observer, opts, 'keyed_limiter', attrs(key)),
  })
}

/**
 * Returns `breaker` as a drop-in instance whose `run` (and `wrap`) emit events: `start` carries
 * `promisepilot.breaker.state`; a refused call finishes `rejected` with no attempt.
 */
export function observeBreaker(
  breaker: Breaker,
  observer: Observer,
  opts: ObserveOptions = {},
): Breaker {
  const run: Breaker['run'] = (fn, o) => {
    const op = operation(observer, opts, 'breaker', undefined, {
      'promisepilot.breaker.state': breaker.state,
    })
    return op.end(() => breaker.run((signal) => op.attempt(() => fn(signal)), o))
  }
  const wrap: Breaker['wrap'] =
    (fn) =>
    (...args) =>
      run(() => fn(...args))
  return delegate(breaker, { run, wrap })
}

// `promisepilot.cache.result` by `status`; `undefined` (a call would call `fn`) is a `miss`.
const cacheResults: Record<string, string> = { fresh: 'hit', stale: 'stale', pending: 'join' }

/**
 * Returns `memoized` as a drop-in memoized function whose calls emit events: `start` carries
 * `promisepilot.cache.result` (`hit`, `stale`, `join` or `miss`, from `status` just before the
 * call), then one `finish`. Background refreshes are not reported. Every member is the original's.
 */
export function observeMemoized<A extends unknown[], T>(
  memoized: MemoizedFn<A, T>,
  observer: Observer,
  opts: ObserveOptions = {},
): MemoizedFn<A, T> {
  return new Proxy(memoized, {
    apply(m, _, args: unknown[]) {
      let r = 'miss'
      try {
        // The trailing caller signal is not part of the key.
        r =
          cacheResults[
            m.status(...((args.at(-1) instanceof AbortSignal ? args.slice(0, -1) : args) as A))!
          ] ?? r
      } catch {
        // A key that cannot be computed: the call rejects with it.
      }
      return operation(observer, opts, 'cache', undefined, { 'promisepilot.cache.result': r }).end(
        () => Reflect.apply(m, _, args) as Promise<T>,
      )
    },
  })
}
