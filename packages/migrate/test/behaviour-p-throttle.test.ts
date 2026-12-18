import * as fc from 'fast-check'
import pThrottle from 'p-throttle'
import * as promisepilot from 'promisepilot'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { run } from './helpers'

// The p-throttle mapping (design Q48, Q58, ADR 41 amendment): one `pThrottle({ limit, interval,
// strict: true })` shared by two functions becomes one `createLimiter({ rate })` whose `.wrap` is
// used for both. The test runs the codemod on a module, evaluates the input with the real
// p-throttle and the output with the workspace promisepilot on fake timers, and compares when
// every call starts.

const input = `const pThrottle = require('p-throttle')

module.exports = (limit, interval, a, b) => {
  const throttle = pThrottle({ limit, interval, strict: true })
  return [throttle(a), throttle(b)]
}
`

type Fn = () => Promise<void>
type Make = (limit: number, interval: number, a: Fn, b: Fn) => [Fn, Fn]

const load = (code: string): Make => {
  const modules: Record<string, unknown> = { 'p-throttle': pThrottle, promisepilot }
  const module = { exports: undefined as unknown }
  new Function('require', 'module', code)((name: string) => modules[name], module)
  return module.exports as Make
}

const output = run('throttled.js', input).output!

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** A call of function `fn` (0 or 1) made `gap` ms after the previous call. */
interface Call {
  gap: number
  fn: 0 | 1
}

/** Makes the calls; resolves with the time each call's function started, in call order. */
async function drive(make: Make, limit: number, interval: number, calls: Call[]) {
  const start = Date.now()
  const starts: number[] = []
  const fns = make(
    limit,
    interval,
    async () => {},
    async () => {},
  )
  const done: Promise<void>[] = []
  for (const [i, { gap, fn }] of calls.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- each call happens after its gap
    await vi.advanceTimersByTimeAsync(gap)
    done.push(fns[fn]().then(() => void (starts[i] = Date.now() - start)))
  }
  await vi.advanceTimersByTimeAsync(calls.length * interval + 1)
  await Promise.all(done)
  return starts
}

const burst = (n: number): Call[] =>
  Array.from({ length: n }, (_, i) => ({ gap: 0, fn: i % 2 }) as Call)

const calls = fc.array(
  fc.record({ gap: fc.integer({ min: 0, max: 300 }), fn: fc.constantFrom<0 | 1>(0, 1) }),
  { minLength: 1, maxLength: 12 },
)

test('the codemod shares one rate-limited limiter between both functions', () => {
  expect(output).toContain('const throttle = createLimiter({ rate: { limit, interval } })')
  expect(output).toContain('return [throttle.wrap(a), throttle.wrap(b)]')
  expect(output).toContain("const { createLimiter } = require('promisepilot')")
})

test('two functions called in a burst start at the same times', async () => {
  // limit + 1 calls: the budget is shared, so the third call waits a full interval.
  const before = await drive(load(input), 2, 100, burst(3))
  expect(before).toEqual([0, 0, 100])
  expect(await drive(load(output), 2, 100, burst(3))).toEqual(before)

  const one = await drive(load(input), 1, 100, burst(4))
  expect(one).toEqual([0, 100, 200, 300])
  expect(await drive(load(output), 1, 100, burst(4))).toEqual(one)
})

test('with limit 1, any sequence of calls starts at the same times', async () => {
  await fc.assert(
    fc.asyncProperty(calls, fc.integer({ min: 1, max: 200 }), async (seq, interval) => {
      const before = await drive(load(input), 1, interval, seq)
      expect(await drive(load(output), 1, interval, seq)).toEqual(before)
    }),
    { numRuns: 60 },
  )
})

test('a longer burst: strict p-throttle also spaces queued calls, the sliding window does not', async () => {
  // The documented difference (summary note): strict p-throttle starts a queued call no sooner
  // than interval / limit after the previous one; promisepilot starts it as soon as the window
  // allows. Both keep at most `limit` starts in any `interval`.
  expect(await drive(load(input), 2, 100, burst(6))).toEqual([0, 0, 100, 150, 200, 250])
  expect(await drive(load(output), 2, 100, burst(6))).toEqual([0, 0, 100, 100, 200, 200])
})

test('any limit and calls: never a later start, never more than limit starts per interval', async () => {
  await fc.assert(
    fc.asyncProperty(
      calls,
      fc.integer({ min: 1, max: 4 }),
      fc.integer({ min: 1, max: 200 }),
      async (seq, limit, interval) => {
        const before = await drive(load(input), limit, interval, seq)
        const after = await drive(load(output), limit, interval, seq)
        for (const [i, t] of after.entries()) expect(t).toBeLessThanOrEqual(before[i]!)
        const sorted = after.toSorted((x, y) => x - y)
        for (let i = limit; i < sorted.length; i++)
          expect(sorted[i]! - sorted[i - limit]!).toBeGreaterThanOrEqual(interval)
      },
    ),
    { numRuns: 100 },
  )
})
