import { defaultClock, type Clock } from '../core/clock'
import { RetryError, toAbortError } from '../core/errors'
import type { Runner } from '../core/runner'
import { anySignal, onAbort } from '../core/signals'
import { operation, type Observer } from '../observe/emit'
import { retryOn } from '../retry/predicates'
import { retry, type RetryOptions } from '../retry/retry'
import { guard } from '../timeout'

/** The signature of `fetch`. */
export type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/** What a `limiter` selector and a dedupe `key` see of a request. */
export interface RequestMeta {
  /** Upper-case method. */
  method: string
  url: URL
  headers: Headers
}

export interface FetchOptions {
  /** The `fetch` to call. Default `globalThis.fetch`, read at every call. */
  fetch?: Fetch
  /**
   * Retry policy, on by default with `retries: 2`; `false` turns it off. `methods` (upper case) are
   * the methods that may be retried, default `GET`, `HEAD`, `OPTIONS`, `TRACE`, `PUT`, `DELETE`;
   * `statuses` the retried statuses, default 408, 425, 429, 500, 502, 503, 504. A `shouldRetry`
   * replaces the status and network-error rule: it sees every response that is not `ok` and every
   * error of a request whose method is in `methods`.
   */
  retry?:
    | false
    | (Omit<RetryOptions, 'signal'> & {
        methods?: string[]
        statuses?: number[]
      })
  /** Time limit in ms for one attempt, until the response headers arrive (`TimeoutError`, retried). */
  timeout?: number
  /** Runs every attempt: a limiter, or a function picking one per request (`undefined`: none). */
  limiter?: Runner | ((request: RequestMeta) => Runner | undefined)
  /**
   * Joins concurrent `GET` and `HEAD` calls without a body that have the same key (default: the
   * method, the URL and every header). Every caller gets its own response. Default `false`.
   */
  dedupe?: boolean | { key?: (request: RequestMeta) => string }
  /** Receives `source: 'fetch'` events (see `promisepilot/observe`). */
  onEvent?: Observer
  /** Sets `promisepilot.name` on every event. */
  name?: string
  /** Time source, for tests. Default `defaultClock`. */
  clock?: Clock
}

const METHODS = ['GET', 'HEAD', 'OPTIONS', 'TRACE', 'PUT', 'DELETE']
const STATUSES = [408, 425, 429, 500, 502, 503, 504]
const network = retryOn.network()
const noop = () => {}

// Cancels the body of a response nobody reads, so it does not hold a connection.
const drop = (res?: Response) => res?.body?.cancel().catch(noop)

// `http.response.status_code` of a response (an attempt's or the call's value or thrown value).
const status = (x: unknown) => {
  const s: unknown = Object(x).status
  return typeof s == 'number' ? { 'http.response.status_code': s } : undefined
}

interface Caller {
  ok(res: Response): void
  no(error: unknown): void
}

interface Join {
  callers: Set<Caller>
  controller: AbortController
}

/**
 * Returns a function with `fetch`'s signature that applies, in this order: `dedupe` (off by
 * default), `retry` (on by default), `limiter` and the per-attempt `timeout`. A response that is not
 * retried resolves the call whatever its status; when retries run out on a status the call resolves
 * with the last response, on an error it rejects with `RetryError`. Retried responses have their
 * body cancelled.
 */
export function createFetch(opts: FetchOptions = {}): Fetch {
  const { timeout, limiter, dedupe, onEvent, clock = defaultClock } = opts
  const r = opts.retry === false ? undefined : (opts.retry ?? {})
  const statuses = r?.statuses ?? STATUSES
  const shouldRetry = r?.shouldRetry
  const key = (dedupe as { key?: (request: RequestMeta) => string })?.key
  const joins = new Map<string, Join>()

  // One call without dedupe: retry → limiter → timeout → fetch.
  const call = (
    input: RequestInfo | URL,
    init: RequestInit,
    req: Request | undefined,
    meta: RequestMeta,
    signal: AbortSignal | undefined,
  ): Promise<Response> => {
    const f = opts.fetch ?? globalThis.fetch
    const runner = typeof limiter == 'function' ? limiter(meta) : limiter
    const { url } = meta
    const op =
      onEvent &&
      operation(
        onEvent,
        opts,
        'fetch',
        undefined,
        {
          'http.request.method': meta.method,
          'server.address': url.hostname,
          'server.port': +url.port || (url.protocol == 'https:' ? 443 : 80),
        },
        status,
      )
    // A stream body cannot be sent twice.
    const retries =
      r && (r.methods ?? METHODS).includes(meta.method) && !(init.body as ReadableStream)?.getReader
        ? (r.retries ?? 2)
        : 0
    // The last response thrown to `retry`: the call resolves with it, or cancels its body.
    let last: Response | undefined
    let paused: number | undefined
    const attempt = (s: AbortSignal) =>
      guard(
        async (t) => {
          const res = await f(req ? req.clone() : input, { ...init, signal: anySignal(signal, t).signal })
          if (shouldRetry ? !res.ok : statuses.includes(res.status)) throw (last = res)
          return res
        },
        timeout,
        s,
        clock,
      )
    const run = () =>
      retry<Response>(
        ({ attempt: n, signal: s }) => {
          if (paused !== undefined) op!.wait('backoff', paused)
          const queued = op?.now()
          const go = (s: AbortSignal) => {
            if (op) {
              op.wait('queue', queued)
              return op.attempt(() => attempt(s), s, n)
            }
            return attempt(s)
          }
          return runner ? runner.run(go, { signal: s }) : go(s)
        },
        {
          clock,
          ...r,
          retries,
          // `retry` treats an undefined `signal` as none.
          signal: signal!,
          shouldRetry: shouldRetry ?? ((e) => e === last || network(e)),
          onRetry(e, ctx) {
            if (op) {
              op.cut(e)
              paused = op.now()
            }
            r!.onRetry?.(e, ctx)
            if (e === last) drop(last)
          },
        },
      ).catch((e: unknown) => {
        // A single attempt rejects with its own error; a status the call gave up on resolves.
        const x = e instanceof RetryError && (!retries || e.cause === last) ? e.cause : e
        if (last && x === last) return last
        drop(last)
        throw x
      })
    return op ? op.end(run) : run()
  }

  return async (input, init = {}) => {
    const req = (input as Request).clone ? (input as Request) : undefined
    const meta: RequestMeta = {
      method: (init.method ?? req?.method ?? 'GET').toUpperCase(),
      url: new URL(req?.url ?? new Request(input).url),
      headers: new Headers(init.headers ?? req?.headers),
    }
    const signal = init.signal ?? req?.signal
    if (!dedupe || !/^(GET|HEAD)$/.test(meta.method) || init.body != null || req?.body) {
      return call(input, init, req, meta, signal)
    }
    if (signal?.aborted) throw toAbortError(signal)
    const k = key ? key(meta) : JSON.stringify([meta.method, meta.url.href, [...meta.headers]])
    let join = joins.get(k)
    if (!join) {
      const j: Join = (join = { callers: new Set(), controller: new AbortController() })
      const done = () => {
        if (joins.get(k) == j) joins.delete(k)
        const callers = [...j.callers]
        j.callers.clear()
        return callers
      }
      joins.set(k, j)
      call(input, init, req, meta, j.controller.signal).then(
        (res) => {
          const callers = done()
          // Every caller but the last gets a clone; the last gets the response itself.
          if (!callers.length) drop(res)
          callers.forEach((c, i) => c.ok(i < callers.length - 1 ? res.clone() : res))
        },
        (error: unknown) => {
          for (const c of done()) c.no(error)
        },
      )
    }
    const j = join
    return new Promise<Response>((resolve, reject) => {
      const caller: Caller = {
        ok(res) {
          off()
          resolve(res)
        },
        no(error) {
          off()
          reject(error)
        },
      }
      const off = onAbort(signal ?? undefined, () => {
        j.callers.delete(caller)
        reject(toAbortError(signal!))
        // The shared call aborts when its last caller has.
        // A join with callers is always the one in `joins`.
        if (!j.callers.size) {
          joins.delete(k)
          j.controller.abort(signal!.reason)
        }
      })
      j.callers.add(caller)
    })
  }
}
