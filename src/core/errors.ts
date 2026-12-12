/** Rejection reason for any operation cancelled through an `AbortSignal`. `cause` holds `signal.reason`. */
export class AbortError extends Error {
  override name = 'AbortError'
  constructor(message = 'The operation was aborted', options?: ErrorOptions) {
    super(message, options)
  }
}

/** Rejection reason when a time limit (`withTimeout`, `attemptTimeout`, `totalTimeout`) runs out. */
export class TimeoutError extends Error {
  override name = 'TimeoutError'
  constructor(message = 'The operation timed out', options?: ErrorOptions) {
    super(message, options)
  }
}

/** Thrown by `retry` when every attempt failed. `attempts` lists each failure; `cause` is the last one. */
export class RetryError extends Error {
  override name = 'RetryError'
  attempts: { error: unknown; at: number }[]
  constructor(attempts: { error: unknown; at: number }[]) {
    super(`Failed after ${attempts.length} attempt(s)`, {
      cause: attempts[attempts.length - 1]?.error,
    })
    this.attempts = attempts
  }
}

/** Throw inside a retried function to stop retrying immediately; `retry` rejects with it. */
export class StopRetry extends Error {
  override name = 'StopRetry'
}

/** Rejection reason for queued tasks dropped by `limiter.clear()`. */
export class QueueClearedError extends Error {
  override name = 'QueueClearedError'
}

/** Error to reject with for an aborted signal: our own errors pass through, anything else is wrapped. */
export const toAbortError = (signal: AbortSignal): AbortError | TimeoutError => {
  const reason: unknown = signal.reason
  return reason instanceof AbortError || reason instanceof TimeoutError
    ? reason
    : new AbortError(undefined, { cause: reason })
}
