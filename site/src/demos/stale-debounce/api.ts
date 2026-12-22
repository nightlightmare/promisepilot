// The in-page "search API" both sides of the demo call: no network. Its latency is a pure function
// of the query and the seed, and shorter queries are slower, so in the replay an earlier, shorter
// query always answers after a later, longer one (docs/design/promo.md Q17).
import type { Clock } from 'promisepilot'
import { hash, mulberry32 } from '../shared/random'

export interface Results {
  /** The query these results are for. */
  query: string
  items: string[]
}

export interface SearchEvent {
  kind: 'sent' | 'aborted' | 'answered'
  /** Request number, from 1 per API instance. */
  request: number
  query: string
  /** `clock.now()` when it happened. */
  at: number
}

export type Search = (query: string, signal?: AbortSignal) => Promise<Results>

const WORDS = [
  'pagination',
  'parallel',
  'pipeline',
  'polling',
  'pool',
  'priority',
  'process',
  'producer',
  'progress',
  'promise',
  'promise.all',
  'promise.allSettled',
  'promise.any',
  'promise.race',
  'promise.withResolvers',
  'promisepilot',
  'promisify',
  'prop',
  'proxy',
  'pub/sub',
]

/**
 * Latency in ms for `query`: 2000 − 250 per character (at least 150), plus up to 100 ms of
 * jitter from a PRNG seeded with the query and `seed`. "pro" takes 1250–1350 ms, "promise"
 * 250–350 ms.
 */
export function latency(query: string, seed: number): number {
  const base = Math.max(150, 2000 - 250 * query.length)
  return Math.round(base + 100 * mulberry32(hash(query) ^ seed)())
}

/** What the API answers for `query`: the words starting with it, at most eight. */
export function lookup(query: string): string[] {
  const q = query.trim().toLowerCase()
  return q ? WORDS.filter((w) => w.startsWith(q)).slice(0, 8) : []
}

/**
 * A search API on `clock`. `search(query, signal?)` resolves with the results after
 * `latency(query, seed)`; when `signal` aborts first it rejects with `signal.reason`. Every
 * request reports `sent`, then `answered` or `aborted`, to `onEvent`.
 */
export function createSearchApi(opts: {
  clock: Clock
  seed?: number
  onEvent?: (event: SearchEvent) => void
}): Search {
  const { clock, seed = 1, onEvent } = opts
  let count = 0
  return (query, signal) =>
    new Promise<Results>((resolve, reject) => {
      const request = ++count
      const emit = (kind: SearchEvent['kind']) =>
        onEvent?.({ kind, request, query, at: clock.now() })
      if (signal?.aborted) {
        emit('aborted')
        return reject(signal.reason)
      }
      emit('sent')
      const onAbort = () => {
        clock.clearTimeout(timer)
        emit('aborted')
        reject(signal?.reason)
      }
      const timer = clock.setTimeout(
        () => {
          signal?.removeEventListener('abort', onAbort)
          emit('answered')
          resolve({ query, items: lookup(query) })
        },
        latency(query, seed),
      )
      signal?.addEventListener('abort', onAbort, { once: true })
    })
}
