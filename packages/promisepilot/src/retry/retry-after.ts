/**
 * Parses a `Retry-After` header value into milliseconds from `now`: delay-seconds (`"120"`) or an
 * HTTP-date (negative when it is past; `retry` clamps every hint to `[0, maxDelay]`). Anything
 * else gives `undefined`.
 */
export function parseRetryAfter(value: string | null | undefined, now: number): number | undefined {
  // A missing value becomes `""`, which matches neither form below.
  const v = value?.trim() ?? ''
  if (/^\d+$/.test(v)) return +v * 1000
  // Require letters so bare numbers like "1.5" aren't read as dates.
  const at = Date.parse(v)
  return /[a-z]/i.test(v) && at === at ? at - now : undefined
}

/**
 * Reads the delay a failed call asks for: `retryAfter` of a `BreakerOpenError` (`0`, a half-open
 * breaker with no free trial place, gives `undefined`), or `Retry-After` from a thrown `Response`
 * or an error with a `response` (ky, axios, ...). Headers may be a `Headers` instance or a plain
 * lower-case map.
 */
export function readRetryAfter(err: unknown, now: number): number | undefined {
  const e = err as
    | { name?: unknown; retryAfter?: number; headers?: unknown; response?: { headers?: unknown } }
    | null
    | undefined
  const headers = (e?.headers ?? e?.response?.headers) as
    | { get?: (name: string) => string | null; 'retry-after'?: string }
    | null
    | undefined
  // The breaker's error is matched by name rather than `instanceof`, so `retry` does not pull in
  // its class. `headers` may be anything; a missing `get` or header reads as `undefined`.
  return e?.name == 'BreakerOpenError'
    ? e.retryAfter || undefined
    : parseRetryAfter(headers?.get?.('retry-after') ?? headers?.['retry-after'], now)
}
