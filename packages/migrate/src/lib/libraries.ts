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
export const NOTES: Partial<Record<Library, string>> = {
  'p-debounce':
    'a newer invocation now aborts the one still running (its AbortSignal fires) and its callers ' +
    'get the newer result; with `before: true`, calls whose leading call failed now reject with ' +
    'its error (p-debounce resolved them with undefined).',
}
