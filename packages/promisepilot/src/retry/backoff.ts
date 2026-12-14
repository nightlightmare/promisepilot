export type Jitter = 'full' | 'equal' | 'decorrelated' | 'none'

export interface BackoffOptions {
  minDelay: number
  maxDelay: number
  factor: number
  jitter: Jitter
}

/**
 * Delay before the retry that follows failed attempt number `attempt` (1-based). Pure:
 * randomness comes from `random`, and `prev` is the previous delay (used by `decorrelated`).
 *
 * - `none`: `min(maxDelay, minDelay * factor^(attempt-1))`, called `base` below
 * - `full`: uniform in `[0, base]`
 * - `equal`: uniform in `[base/2, base]`
 * - `decorrelated`: `min(maxDelay, uniform in [minDelay, prev * 3])`; `factor` is not used
 */
export function backoff(
  attempt: number,
  { minDelay, maxDelay, factor, jitter }: BackoffOptions,
  prev: number,
  random: () => number,
): number {
  if (jitter == 'decorrelated') {
    return Math.min(maxDelay, minDelay + random() * Math.max(0, prev * 3 - minDelay))
  }
  // `|| 0` turns `0 * Infinity` (NaN) into 0 when minDelay is 0 and the power overflows.
  const base = Math.min(maxDelay, minDelay * factor ** (attempt - 1)) || 0
  return jitter == 'full'
    ? random() * base
    : jitter == 'equal'
      ? (base + random() * base) / 2
      : base
}
