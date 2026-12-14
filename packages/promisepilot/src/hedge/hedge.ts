import type { Clock } from '../core/clock'
import { AbortError, toAbortError } from '../core/errors'
import { delay, fail, int } from '../core/range'
import { onAbort, throwIfAborted } from '../core/signals'
import type { FixedArgs, NoArgs } from '../timing/engine'

/** A hedge delay taken from the latencies `hedged` has recorded. */
export interface PercentileDelay {
  /** Percentile of the recorded latencies, in `[0, 100]` (nearest rank): `95` is p95. */
  percentile: number
  /** How many of the latest latencies are kept: an integer ≥ 1. Default 100. */
  window?: number
  /** Delay in ms until `window / 5` latencies are recorded; always used by `hedge`. */
  initial: number
}

export interface HedgeOptions {
  /** Time in ms to wait for an attempt before starting the next hedge (finite, ≥ 0), or a percentile. */
  delay: number | PercentileDelay
  /** Extra attempts: an integer ≥ 0. Default 1. */
  maxHedges?: number
  signal?: AbortSignal
  /** Time source, for tests. Default: `Date.now` and the global timers. */
  clock?: Clock
}

type Settle = (x: unknown) => void

// Validates the options; returns `maxHedges` and the fixed delay (`initial` for a percentile).
const parse = ({ delay: d, maxHedges: h = 1 }: HedgeOptions): [number, number] => {
  if (!(h >= 0 && h % 1 == 0)) fail('maxHedges')
  if (typeof d == 'number') return [h, delay(d, 'delay')]
  if (!(d.percentile >= 0 && d.percentile <= 100)) fail('percentile')
  int(d.window ?? 100, 'window')
  return [h, delay(d.initial, 'initial')]
}

// Runs the race of one call; `wait` gives the delay before the next hedge, `won` gets the latency
// of the winning attempt.
const race = <T>(
  fn: (signal: AbortSignal) => Promise<T>,
  hedges: number,
  wait: () => number,
  signal: AbortSignal | undefined,
  clock: Clock | undefined,
  resolve: Settle,
  reject: Settle,
  won?: (ms: number) => void,
) => {
  throwIfAborted(signal)
  // Without a clock the global timers and `Date.now` are used directly: no `defaultClock` bundled.
  const now = clock ? () => clock.now() : Date.now
  const timers = clock ?? (globalThis as unknown as Clock)
  // Attempts still running: an outcome counts only while its attempt is in here.
  const live = new Set<AbortController>()
  let n = 0
  let first: unknown
  let timer: unknown
  // Settles the call: stops hedging and aborts the attempts still running with `reason`.
  const end = (settle: Settle, x: unknown, reason?: unknown) => {
    timers.clearTimeout(timer)
    off()
    for (const c of live) c.abort(reason)
    live.clear()
    settle(x)
  }
  const start = () => {
    const c = new AbortController()
    const i = n++
    const at = now()
    live.add(c)
    if (n <= hedges) timer = timers.setTimeout(start, wait())
    new Promise<T>((r) => r(fn(c.signal))).then(
      (value) => {
        if (live.delete(c)) {
          won?.(now() - at)
          end(resolve, value, new AbortError('Another attempt won'))
        }
      },
      (error: unknown) => {
        if (!i) first = error
        // Every started attempt failed: what the caller would have got without hedging.
        if (live.delete(c) && !live.size) end(reject, first)
      },
    )
  }
  const off = onAbort(signal, () => {
    const error = toAbortError(signal!)
    end(reject, error, error)
  })
  start()
}

/**
 * Calls `fn` and, while no attempt has succeeded, starts it again (a hedge) after every `delay`
 * ms, up to `maxHedges` times. The first success wins and every attempt still running is aborted.
 * A failed attempt does not stop the others; once every started attempt has failed, rejects with
 * the primary's error. Only for idempotent operations. Invalid options reject with `RangeError`.
 */
export function hedge<T>(fn: (signal: AbortSignal) => Promise<T>, opts: HedgeOptions): Promise<T> {
  return new Promise((resolve, reject) => {
    const [h, d] = parse(opts)
    race(fn, h, () => d, opts.signal, opts.clock, resolve as Settle, reject)
  })
}

/**
 * Wraps `fn` so that every call is hedged like `hedge`. With a percentile `delay` it records the
 * latency of every winning attempt (from that attempt's start) in a window shared by all calls.
 * `fn` gets an `AbortSignal` as its last argument; it may omit the signal parameter if it has no
 * optional or rest parameters. Invalid options throw `RangeError`.
 */
export function hedged<F extends () => Promise<unknown>>(
  fn: F & NoArgs<F>,
  opts: Omit<HedgeOptions, 'signal'>,
): () => Promise<Awaited<ReturnType<F>>>
export function hedged<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  opts: Omit<HedgeOptions, 'signal'>,
): (...args: A) => Promise<T>
export function hedged<A extends unknown[], T>(
  fn: ((...args: A) => Promise<T>) & FixedArgs<A>,
  opts: Omit<HedgeOptions, 'signal'>,
): (...args: A) => Promise<T>
export function hedged<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>,
  opts: Omit<HedgeOptions, 'signal'>,
): (...args: A) => Promise<T> {
  const [h, initial] = parse(opts)
  const d = opts.delay
  const w = (d as PercentileDelay).window ?? 100
  // The latest `w` latencies, as a ring buffer.
  const lat: number[] = []
  let i = 0
  const wait =
    typeof d == 'number'
      ? () => d
      : () => {
          if (lat.length * 5 < w) return initial
          // oxlint-disable-next-line unicorn/no-array-sort -- sorts a copy; toSorted is ES2023
          const s = [...lat].sort((a, b) => a - b)
          return s[Math.ceil((d.percentile * s.length) / 100) - 1] ?? s[0]!
        }
  return (...args) =>
    new Promise((resolve, reject) =>
      race(
        (signal) => fn(...args, signal),
        h,
        wait,
        undefined,
        opts.clock,
        resolve as Settle,
        reject,
        (ms) => (lat[i++ % w] = ms),
      ),
    )
}
