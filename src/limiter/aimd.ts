import { status } from '../retry/predicates'
import { count, fail } from './count'

/**
 * Adaptive concurrency spec for `createLimiter({ concurrency })`, made by `aimd`. A spec holds no
 * state: every limiter calls it once with a `set(limit)` callback to create its own state, a
 * function that watches each task's promise from the moment it starts and calls `set` when the
 * limit changes. The call shape is internal and may change.
 */
export type ConcurrencyStrategy = (
  set: (limit: number) => void,
) => <T>(task: Promise<T>) => Promise<T>

export interface AimdOptions {
  /** Lowest limit: an integer ≥ 1. Default 1. */
  min?: number
  /** Highest limit: an integer ≥ `min`, or `Infinity`. Default 64. */
  max?: number
  /** Limit when a limiter is created: an integer in `[min, max]`. Default `min`. */
  initial?: number
  /** Factor applied to the limit on overload: a number in `[0, 1)`. Default 0.5. */
  decrease?: number
  /** Which errors mean overload. Default `retryOn.status(429, 503)`. */
  isOverload?: (err: unknown) => boolean
}

/**
 * Adaptive concurrency (additive increase, multiplicative decrease, like TCP). Each successful task
 * adds `1 / current` to the limit (+1 after `current` successes), up to `max`. An overload error
 * sets it to `max(min, floor(current · decrease))`, at most once per in-flight generation: tasks
 * that started before the last decrease cannot decrease it again, so a burst of concurrent 429s
 * halves the limit once. Other errors change nothing. The result is a spec: every limiter that
 * gets it keeps its own limit, starting at `initial`.
 */
export const aimd = (opts: AimdOptions = {}): ConcurrencyStrategy => {
  const { min = 1, max = 64, decrease = 0.5, isOverload = status(429, 503) } = opts
  const initial = opts.initial ?? min
  count(min, 'min')
  if (!(count(max, 'max', true) >= min)) fail('max')
  if (!(count(initial, 'initial') >= min && initial <= max)) fail('initial')
  if (!(decrease >= 0 && decrease < 1)) fail('decrease')
  return (set) => {
    let limit = initial
    // Successes since the limit last changed, and the generation: bumped on every decrease.
    let acks = 0
    let gen = 0
    set(limit)
    return (task) => {
      const g = gen
      return task.then(
        (value) => {
          if (++acks >= limit) {
            acks = 0
            if (limit < max) set(++limit)
          }
          return value
        },
        (error: unknown) => {
          let overload = true
          try {
            overload = isOverload(error)
          } catch (thrown) {
            // A throwing `isOverload` counts as overload and rejects the task with its own error.
            error = thrown
          }
          if (overload && g == gen) {
            gen++
            acks = 0
            set((limit = Math.max(min, Math.floor(limit * decrease))))
          }
          throw error
        },
      )
    }
  }
}
