/**
 * Sliding-window rate limit: at most `limit` starts in any `interval` ms.
 * Keeps the last `limit` start times in a ring buffer; `head` points at the oldest.
 */
export const createWindow = (
  limit: number,
  interval: number,
): { wait(now: number): number; record(now: number): void } => {
  const starts: number[] = []
  let head = 0
  return {
    /** Ms until the next start is allowed; 0 means now. */
    wait: (now) => (starts.length < limit ? 0 : Math.max(0, starts[head]! + interval - now)),
    record(now) {
      if (starts.length < limit) starts.push(now)
      else {
        starts[head] = now
        head = (head + 1) % limit
      }
    },
  }
}
