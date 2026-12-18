/** The packages the codemod migrates from (design Q40), in `--only` order. */
export const LIBRARIES = ['p-retry', 'p-limit', 'p-throttle', 'p-debounce'] as const

export type Library = (typeof LIBRARIES)[number]

export const isLibrary = (name: unknown): name is Library =>
  (LIBRARIES as readonly unknown[]).includes(name)

/** Parses an `only` option (`'p-limit,p-retry'` or an array); unknown names are dropped. */
export function parseOnly(only: unknown): Library[] {
  if (only === undefined) return [...LIBRARIES]
  const names = Array.isArray(only) ? only : String(only).split(',')
  return LIBRARIES.filter((lib) => names.some((name) => String(name).trim() === lib))
}

/**
 * Differences that apply to every converted call, printed once in the summary instead of as a
 * TODO at each call (design Q46–Q49).
 */
export const NOTES: Record<Library, string> = {
  'p-retry':
    'promisepilot also retries TypeErrors that are not network errors, honours Retry-After, and ' +
    'rejects with RetryError (the last error as its cause) when retries run out.',
  'p-limit':
    "a limiter's clear() always rejects the queued calls with QueueClearedError (p-limit left " +
    'them pending, or rejected with an AbortError when rejectOnClear: true); fn is called as a ' +
    'method of its object (api.get(path)); a synchronous fn still works but TypeScript asks for ' +
    'a promise.',
  'p-throttle':
    'the rate window slides: at most limit starts in any interval. Non-strict p-throttle used ' +
    'fixed windows (up to 2 × limit around a boundary); strict p-throttle also spaced queued ' +
    'calls interval / limit apart, so a long burst may now start sooner. The wrapped function ' +
    "no longer gets the caller's this. createLimiter throws a RangeError for a limit that is not " +
    'an integer ≥ 1 or an interval that is not > 0; a synchronous fn still works but TypeScript ' +
    'asks for a promise.',
  'p-debounce':
    'a newer invocation now aborts the one still running (its AbortSignal fires) and its callers ' +
    'get the newer result; with before: true, calls whose leading call failed now reject with ' +
    'its error (p-debounce resolved them with undefined).',
}
