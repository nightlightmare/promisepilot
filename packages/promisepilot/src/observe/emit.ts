import type { Clock } from '../core/clock'

/** Flat attributes of an event: `promisepilot.*` and semantic-convention names. */
export type PilotAttributes = Record<string, string | number | boolean>

/**
 * One event of an operation (one observed call): `start` when it is called, then `wait` and
 * `attempt` events, then exactly one `finish`. `wait`, `attempt` and `finish` are emitted when
 * what they describe ends.
 */
export interface PilotEvent {
  type: 'start' | 'wait' | 'attempt' | 'finish'
  /** Operation id, unique per process; joins the events of one call. */
  id: number
  /** `clock.now()` when it happened (ended), in ms. */
  time: number
  /** Present on a failed `attempt` or `finish`: what it failed with. */
  error?: unknown
  attributes: PilotAttributes
}

/** Receives every event. Exceptions it throws are ignored. */
export type OnEvent = (event: PilotEvent) => void

/** What `around` gets about the attempt it wraps. */
export interface AttemptInfo {
  id: number
  /** 1-based attempt number. */
  attempt: number
  attributes: PilotAttributes
}

/**
 * An event callback, or an object with one and an optional `around` hook that runs every attempt
 * (call `fn` and return its result), for example inside a tracing context. An exception thrown by
 * `around` fails that attempt.
 */
export type Observer =
  | OnEvent
  | {
      onEvent: OnEvent
      around?: <T>(info: AttemptInfo, fn: () => T) => T
    }

export interface ObserveOptions {
  /** Sets `promisepilot.name` on every event. */
  name?: string
  /** Time source of `time` and durations; only `now()` is used. Default `Date.now()`. */
  clock?: Clock
}

/** The events of one call, as the observers drive them. */
export interface Operation {
  /** Current time on the observer's clock. */
  now(): number
  /** Reports a wait of `kind` from `since` (default: the start) to now, if it is longer than 0 ms. */
  wait(kind: string, since?: number): void
  /**
   * Runs `fn` as attempt `n` (default: the next one) through `around` and reports it when it
   * settles. `signal` is the attempt's own signal: if the attempt is cut while it is still running,
   * an aborted `signal` gives its error.
   */
  attempt<T>(fn: () => Promise<T>, signal?: AbortSignal, n?: number): Promise<T>
  /** Ends every attempt still running with its aborted signal's reason, else with `error`. */
  cut(error?: unknown): void
  /** Calls the primitive and reports `finish` when it settles; the result is passed on unchanged. */
  end<T>(call: () => Promise<T>): Promise<T>
}

const P = 'promisepilot.'

// Operation ids, shared by every observer (and `createFetch`): unique per process.
let ids = 0

/** `promisepilot.outcome` of a failure, by the error's `name` so no error class is bundled. */
export const outcome = (error: unknown): string => {
  const name = (error as Error | null)?.name
  return name == 'AbortError'
    ? 'aborted'
    : name == 'TimeoutError'
      ? 'timeout'
      : name == 'BreakerOpenError' || name == 'QueueClearedError'
        ? 'rejected'
        : 'error'
}

/** `error.type`: the error's `name`, else a thrown response's status, else `'_OTHER'`. */
export const errorType = (error: unknown): string => {
  const { name, status } = Object(error) as { name?: unknown; status?: unknown }
  return typeof name == 'string' ? name : typeof status == 'number' ? `${status}` : '_OTHER'
}

/**
 * Starts an operation of `source`: emits `start` now. `base` attributes go on every event,
 * `start` ones on `start` only; `result` adds attributes of an attempt's or the operation's value
 * or error to its `attempt` and `finish` events.
 */
export const operation = (
  observer: Observer,
  { name, clock }: ObserveOptions,
  source: string,
  base?: PilotAttributes,
  start?: PilotAttributes,
  result?: (x: unknown) => PilotAttributes | undefined,
): Operation => {
  const { onEvent, around } = typeof observer == 'function' ? { onEvent: observer } : observer
  const now = clock ? () => clock.now() : Date.now
  const id = ++ids
  const attrs: PilotAttributes = { [P + 'source']: source, ...base }
  if (name !== undefined) attrs[P + 'name'] = name
  const begin = now()
  // Ends each attempt still running.
  const live = new Set<(failed: boolean, x?: unknown) => void>()
  let attempts = 0
  // Emits `type` with `a`; with `since`, its duration; with `failed` set, its outcome.
  const emit = (
    type: PilotEvent['type'],
    a: PilotAttributes,
    time = now(),
    since?: number,
    failed?: boolean,
    x?: unknown,
  ) => {
    // `x` is undefined on `start` and `wait`.
    const attributes = { ...attrs, ...a, ...result?.(x) }
    if (since !== undefined) attributes[P + 'duration_ms'] = time - since
    if (failed !== undefined) attributes[P + 'outcome'] = failed ? outcome(x) : 'success'
    if (failed) attributes['error.type'] = errorType(x)
    try {
      onEvent(failed ? { type, id, time, error: x, attributes } : { type, id, time, attributes })
    } catch {
      // Observation never changes an outcome.
    }
  }
  const cut = (x?: unknown) => {
    for (const close of live) close(true, x)
  }
  const fin = (failed: boolean, x?: unknown) => {
    cut(x)
    emit('finish', { [P + 'attempts']: attempts }, undefined, begin, failed, x)
  }
  emit('start', { ...start }, begin)
  return {
    now,
    wait(kind, since = begin) {
      const time = now()
      if (time > since) emit('wait', { [P + 'wait.kind']: kind }, time, since)
    },
    attempt<T>(fn: () => Promise<T>, signal?: AbortSignal, n = attempts + 1): Promise<T> {
      const a = { [P + 'attempt']: (attempts = n) }
      const since = now()
      const close = (failed: boolean, x?: unknown) => {
        if (live.delete(close)) {
          emit(
            'attempt',
            a,
            undefined,
            since,
            failed,
            failed && signal?.aborted ? signal.reason : x,
          )
        }
      }
      live.add(close)
      const p = new Promise<T>((r) =>
        r(around ? around({ id, attempt: n, attributes: { ...attrs, ...a } }, fn) : fn()),
      )
      p.then(
        (v) => close(false, v),
        (x: unknown) => close(true, x),
      )
      return p
    },
    cut,
    end(call) {
      let p
      try {
        p = call()
      } catch (x) {
        fin(true, x)
        throw x
      }
      return p.then(
        (value) => {
          fin(false, value)
          return value
        },
        (x: unknown) => {
          fin(true, x)
          throw x
        },
      )
    },
  }
}
