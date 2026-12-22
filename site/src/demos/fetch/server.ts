// The flaky server of the fetch demo (docs/design/promo.md Q20): a function with `fetch`'s
// signature, passed to `createFetch({ fetch })`. Nothing leaves the page: it answers with
// `new Response(...)` after a simulated latency on the demo's clock, honours `init.signal`, and
// fails as its settings say. Every random choice comes from a seeded PRNG, so a seed replays the
// same sequence of answers.
import type { Clock } from 'promisepilot'
import { mulberry32 } from '../shared/random'

export interface ServerSettings {
  /** Share of requests that fail, in `[0, 0.9]`. */
  failureRate: number
  /** How a request fails: with this status, or as a network error (`TypeError`). */
  failure: 503 | 429 | 'network'
  /** `Retry-After` in seconds on failed responses, or none. */
  retryAfter: number | undefined
  /** Share of requests in the slow tail, in `[0, 1]`. */
  slowShare: number
  /** Latency in ms of a slow request. */
  slowLatency: number
  /** Every request fails (as `failure` says). */
  outage: boolean
}

export const DEFAULT_SETTINGS: ServerSettings = {
  failureRate: 0,
  failure: 503,
  retryAfter: undefined,
  slowShare: 0,
  slowLatency: 1000,
  outage: false,
}

/** Latency in ms of a request that is not in the slow tail: 40 ms plus up to 80 ms. */
export const FAST = { min: 40, spread: 80 }

export interface ServerRequest {
  /** Request number, from 1 per server (or since the last `reset`). */
  n: number
  method: string
  url: string
  signal: AbortSignal | undefined
}

export interface FlakyServer {
  /** The `fetch` to pass to `createFetch`. */
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  /** Read at every request: change it at any time. */
  settings: ServerSettings
  /** Requests the server saw since the last `reset`. */
  readonly seen: number
  readonly seed: number
  /** Starts over: the request counter at 0 and the PRNG at `seed`. */
  reset(seed?: number): void
}

/**
 * A flaky server on `clock`. Each request draws three numbers from the PRNG: whether it fails,
 * whether it is slow, and its jitter; it then answers `200` with a small JSON body, fails with
 * `settings.failure` (a status with an optional `Retry-After`, or a rejected `TypeError` like a
 * network error), or rejects with `signal.reason` when its signal aborts first.
 */
export function createFlakyServer(opts: {
  clock: Clock
  seed?: number
  settings?: Partial<ServerSettings>
  onRequest?: (request: ServerRequest) => void
}): FlakyServer {
  const { clock, onRequest } = opts
  const settings: ServerSettings = { ...DEFAULT_SETTINGS, ...opts.settings }
  let seed = opts.seed ?? 1
  let random = mulberry32(seed)
  let seen = 0

  const fetch = (input: RequestInfo | URL, init: RequestInit = {}) =>
    new Promise<Response>((resolve, reject) => {
      const signal = init.signal ?? undefined
      const n = ++seen
      const url = input instanceof Request ? input.url : String(input)
      const method = (
        init.method ?? (input instanceof Request ? input.method : 'GET')
      ).toUpperCase()
      onRequest?.({ n, method, url, signal })
      const fails = settings.outage || random() < settings.failureRate
      const slow = random() < settings.slowShare
      const jitter = random()
      if (signal?.aborted) return reject(signal.reason)
      const latency = slow ? settings.slowLatency : FAST.min + Math.round(FAST.spread * jitter)
      const onAbort = () => {
        clock.clearTimeout(timer)
        reject(signal?.reason)
      }
      const timer = clock.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        if (!fails) return resolve(Response.json({ ok: true, request: n }))
        const { failure, retryAfter } = settings
        if (failure === 'network') return reject(new TypeError('Failed to fetch'))
        const headers = retryAfter === undefined ? undefined : { 'Retry-After': String(retryAfter) }
        resolve(new Response(null, { status: failure, ...(headers && { headers }) }))
      }, latency)
      signal?.addEventListener('abort', onAbort, { once: true })
    })

  return {
    fetch,
    settings,
    get seen() {
      return seen
    },
    get seed() {
      return seed
    },
    reset(next = seed) {
      seed = next
      random = mulberry32(seed)
      seen = 0
    },
  }
}
