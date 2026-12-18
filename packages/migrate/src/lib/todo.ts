/** Prefix of every comment the codemod writes (ADR 41, design Q43). */
export const TODO_TAG = 'TODO(promisepilot-migrate):'

/**
 * One fixed message per kind, documented with its manual fix in the package README. The text is
 * the comment's identity: a statement that already carries it gets no second copy.
 */
export const TODO_MESSAGES = {
  'namespace-import':
    '`import * as` is not converted: import the default export by name and run the codemod again',
  're-export': 're-exports are not converted: re-export the promisepilot equivalent by hand',
  'dynamic-import': 'dynamic import() is not converted: convert the code that uses it by hand',
  require:
    'this require() is not converted: use a top-level `const x = require(…)` or destructure it',
  'type-only': "a type from the source package is kept: use promisepilot's types instead",
  'retry-input':
    'the input expression is now evaluated on every attempt: move it into a variable if that matters',
  'retry-this': 'retryable calls fn without `this`: bind the method if it reads `this`',
  'retry-randomize':
    "jitter: 'full' waits a random 0-100 % of the delay (p-retry's randomize waited 100-200 %): check the delays",
  'retry-max-retry-time':
    'maxRetryTime is now totalTimeout: it also aborts the running attempt and rejects with TimeoutError',
  'retry-should-retry':
    'shouldRetry now gets (error, { attempt, retriesLeft, elapsed }): rewrite it for these arguments',
  'retry-on-failed-attempt':
    'onFailedAttempt has no exact equivalent: move it to onRetry (not called after the last attempt)',
  'retry-should-consume-retry':
    'shouldConsumeRetry has no promisepilot equivalent: every failed attempt now uses a retry',
  'retry-unref': 'unref has no promisepilot equivalent: a pending retry keeps the process alive',
  'retry-options':
    "options passed through as is: rename minTimeout/maxTimeout/randomize/maxRetryTime and write out p-retry's defaults",
  'retry-stop':
    'retry rejects with this StopRetry (p-retry rejected with the error it wrapped): check what catches it',
  'retry-other': 'this use of p-retry is not converted: rewrite it with retry or retryable by hand',
  'limit-kept':
    'this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand',
  'limit-clear':
    'clear() rejects the queued calls with QueueClearedError (clearQueue() left them pending): handle that rejection where they are awaited',
  'limit-deferred':
    'fn and its arguments are now read when the task starts, not when it is queued: check they do not change in between',
  'limit-function-clear':
    'the wrapped function has no clearQueue(): keep the createLimiter in a variable and call its clear()',
  'limit-other': 'this use of p-limit is not converted: rewrite it with createLimiter by hand',
  'throttle-options':
    'p-throttle options other than a literal { limit, interval, strict } are not converted: this throttle is kept',
  'throttle-no-equivalent':
    'signal, onDelay and weight have no promisepilot equivalent: this throttle is kept',
  'throttle-range':
    'createLimiter needs an integer limit ≥ 1 and an interval > 0: this throttle is kept',
  'throttle-escapes':
    'this throttle is used other than as throttle(fn): it is kept; convert it and its uses by hand',
  'throttle-property':
    "isEnabled, queueSize and abort do not exist on a wrapped function: use the limiter's size, pause() or clear()",
  'throttle-this':
    "the wrapped function no longer gets the caller's `this`: bind it to its object or rewrite it as an arrow function",
  'throttle-other':
    'this use of p-throttle is not converted: rewrite it with createLimiter({ rate }) by hand',
  'debounce-fn-signal':
    'fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter',
  'debounce-signal':
    "the signal option was dropped: call the debounced function's cancel() when it aborts",
  'debounce-after':
    'pDebounce.promise with `after: true` has no promisepilot equivalent: kept as is',
  'debounce-other':
    'this use of p-debounce is not converted: rewrite it with debounceAsync by hand',
} as const

export type TodoKind = keyof typeof TODO_MESSAGES

/** The text of a TODO line comment of `kind`, without the leading `//`. */
export const todoText = (kind: TodoKind): string => ` ${TODO_TAG} ${TODO_MESSAGES[kind]}`

const kindByMessage = new Map<string, TodoKind>(
  Object.entries(TODO_MESSAGES).map(([kind, message]) => [message, kind as TodoKind]),
)

export interface TodoLocation {
  kind: TodoKind
  /** 1-based line in the transformed source. */
  line: number
}

/** Every known TODO comment in `source`, in order. Comments edited by hand are not counted. */
export function findTodos(source: string): TodoLocation[] {
  const found: TodoLocation[] = []
  source.split('\n').forEach((text, i) => {
    const at = text.indexOf(`// ${TODO_TAG} `)
    const kind = at < 0 ? undefined : kindByMessage.get(text.slice(at + TODO_TAG.length + 4).trim())
    if (kind) found.push({ kind, line: i + 1 })
  })
  return found
}
