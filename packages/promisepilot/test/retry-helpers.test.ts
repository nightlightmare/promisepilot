import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { TimeoutError } from '../src/core/errors'
import { backoff, type BackoffOptions } from '../src/retry/backoff'
import { retryOn } from '../src/retry/predicates'
import { BreakerOpenError } from '../src/core/errors'
import { parseRetryAfter, readRetryAfter } from '../src/retry/retry-after'

const opts = (jitter: BackoffOptions['jitter']): BackoffOptions => ({
  minDelay: 100,
  maxDelay: 1000,
  factor: 2,
  jitter,
})

describe('backoff', () => {
  // attempt -> expected delay with random() fixed at 0.5
  it.each([
    ['none', [100, 200, 400, 800, 1000, 1000]],
    ['full', [50, 100, 200, 400, 500, 500]],
    ['equal', [75, 150, 300, 600, 750, 750]],
  ] as const)('%s jitter follows the expected table', (jitter, expected) => {
    const got = expected.map((_, i) => backoff(i + 1, opts(jitter), 0, () => 0.5))
    expect(got).toEqual(expected)
  })

  it('full and equal jitter span their documented ranges', () => {
    expect(backoff(3, opts('full'), 0, () => 0)).toBe(0)
    expect(backoff(3, opts('full'), 0, () => 1)).toBe(400)
    expect(backoff(3, opts('equal'), 0, () => 0)).toBe(200)
    expect(backoff(3, opts('equal'), 0, () => 1)).toBe(400)
  })

  it('decorrelated jitter grows from the previous delay and is capped', () => {
    const o = opts('decorrelated')
    // min + random * (prev * 3 - min)
    expect(backoff(1, o, 100, () => 0)).toBe(100)
    expect(backoff(1, o, 100, () => 0.5)).toBe(200)
    expect(backoff(2, o, 200, () => 1)).toBe(600)
    expect(backoff(5, o, 900, () => 1)).toBe(1000)
  })

  it('does not overflow at attempt 1000', () => {
    for (const jitter of ['none', 'full', 'equal', 'decorrelated'] as const) {
      const d = backoff(1000, opts(jitter), 1000, () => 0.99)
      expect(Number.isFinite(d)).toBe(true)
      expect(d).toBeLessThanOrEqual(1000)
    }
    expect(backoff(1000, { ...opts('none'), minDelay: 0 }, 0, () => 0.5)).toBe(0)
  })

  it('always stays within [0, maxDelay] (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5000 }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.double({ min: 1, max: 10, noNaN: true }),
        fc.constantFrom('none', 'full', 'equal', 'decorrelated' as const),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        (attempt, minDelay, span, factor, jitter, r) => {
          const o = { minDelay, maxDelay: minDelay + span, factor, jitter }
          const d = backoff(attempt, o, minDelay + span, () => r)
          expect(d).toBeLessThanOrEqual(o.maxDelay)
          const floor = jitter === 'decorrelated' ? minDelay : 0
          expect(d).toBeGreaterThanOrEqual(floor)
        },
      ),
    )
  })

  it('without jitter is monotonic in the attempt number (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 200 }), (attempt) => {
        const o = opts('none')
        expect(backoff(attempt + 1, o, 0, Math.random)).toBeGreaterThanOrEqual(
          backoff(attempt, o, 0, Math.random),
        )
      }),
    )
  })
})

describe('Retry-After', () => {
  const now = Date.UTC(2026, 0, 1, 0, 0, 0)

  it('parses delay-seconds', () => {
    expect(parseRetryAfter('120', now)).toBe(120_000)
    expect(parseRetryAfter(' 0 ', now)).toBe(0)
  })

  it('parses an HTTP-date relative to now, negative when past', () => {
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:30 GMT', now)).toBe(30_000)
    expect(parseRetryAfter('Wed, 31 Dec 2025 23:59:00 GMT', now)).toBe(-60_000)
  })

  it('ignores missing and malformed values', () => {
    for (const v of [null, undefined, '', '1.5', '-3', 'soon', 'Foo, 99 Bar 2026']) {
      expect(parseRetryAfter(v, now)).toBeUndefined()
    }
  })

  it('reads the header from a Response, a response-carrying error, or a plain header map', () => {
    const response = new Response(null, { status: 429, headers: { 'Retry-After': '2' } })
    expect(readRetryAfter(response, now)).toBe(2000)
    expect(readRetryAfter({ response }, now)).toBe(2000)
    expect(readRetryAfter({ response: { headers: { 'retry-after': '3' } } }, now)).toBe(3000)
    expect(readRetryAfter(new Response(null, { status: 503 }), now)).toBeUndefined()
    for (const e of [undefined, null, 'x', 42, new Error('x'), { headers: null }]) {
      expect(readRetryAfter(e, now)).toBeUndefined()
    }
  })
  it('reads retryAfter from a BreakerOpenError; 0 means no hint', () => {
    expect(readRetryAfter(new BreakerOpenError(1500), now)).toBe(1500)
    expect(readRetryAfter(new BreakerOpenError(0), now)).toBeUndefined()
    // Only our error: another error with a `retryAfter` field is not read.
    expect(readRetryAfter({ retryAfter: 100 }, now)).toBeUndefined()
  })
})

describe('retryOn', () => {
  it('network() matches fetch network failures and transient socket codes', () => {
    const network = retryOn.network()
    for (const message of [
      'Failed to fetch',
      'fetch failed',
      'NetworkError when attempting to fetch resource.',
      'Load failed',
      'Network request failed',
    ]) {
      expect(network(new TypeError(message))).toBe(true)
    }
    for (const code of ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EPIPE', 'EAI_AGAIN']) {
      expect(network(Object.assign(new Error('x'), { code }))).toBe(true)
      expect(network(new TypeError('fetch failed', { cause: { code } }))).toBe(true)
    }
    expect(network(new TimeoutError())).toBe(true)
    expect(network(new DOMException('timed out', 'TimeoutError'))).toBe(true)
  })

  it('network() rejects programming errors and other values', () => {
    const network = retryOn.network()
    for (const e of [
      new TypeError("Cannot read properties of undefined (reading 'fetch')"),
      new Error('Failed to fetch'),
      Object.assign(new Error('x'), { code: 'ENOENT' }),
      undefined,
      null,
      'ECONNRESET',
    ]) {
      expect(network(e)).toBe(false)
    }
  })

  it('status() defaults to transient HTTP statuses', () => {
    const status = retryOn.status()
    for (const s of [408, 425, 429, 500, 502, 503, 504]) {
      expect(status(new Response(null, { status: s }))).toBe(true)
    }
    for (const s of [400, 401, 404, 501]) {
      expect(status(new Response(null, { status: s }))).toBe(false)
    }
  })

  it('status() reads status, statusCode or response.status', () => {
    const status = retryOn.status(418)
    expect(status({ status: 418 })).toBe(true)
    expect(status({ statusCode: 418 })).toBe(true)
    expect(status({ response: { status: 418 } })).toBe(true)
    expect(status({ status: 429 })).toBe(false)
    expect(status(undefined)).toBe(false)
    expect(status('418')).toBe(false)
  })

  it('any() matches when any predicate does', () => {
    const pred = retryOn.any(retryOn.status(429), (e) => e === 'custom')
    expect(pred({ status: 429 })).toBe(true)
    expect(pred('custom')).toBe(true)
    expect(pred({ status: 500 })).toBe(false)
    expect(retryOn.any()('anything')).toBe(false)
  })
})
