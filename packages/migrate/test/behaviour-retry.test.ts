import * as fc from 'fast-check'
import pRetry from 'p-retry'
import * as promisepilot from 'promisepilot'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { run } from './helpers'

// The explicit p-retry defaults (design Q42, Q46, Q58): `pRetry(input)` becomes `retry(input', {
// retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })`. The test runs the codemod
// on a module, evaluates the input with the real p-retry and the output with the workspace
// promisepilot on fake timers, and compares the attempts, their times and how the call settles.

type Make = (fn: (attempt: number) => Promise<string>) => Promise<string>

const load = (code: string): Make => {
  const modules: Record<string, unknown> = { 'p-retry': pRetry, promisepilot }
  const module = { exports: undefined as unknown }
  new Function('require', 'module', code)((name: string) => modules[name], module)
  return module.exports as Make
}

const module = (options: string) => `const pRetry = require('p-retry')

module.exports = (fn) => pRetry(async (attempt) => fn(attempt)${options})
`

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

interface Outcome {
  /** `[attempt number, ms since the call]` per attempt. */
  attempts: [number, number][]
  settled: { value: string } | { error: unknown }
  at: number
}

/** Calls `make` with a function that fails `k` times, then resolves; runs every timer. */
async function drive(make: Make, k: number): Promise<Outcome> {
  const start = Date.now()
  const attempts: [number, number][] = []
  const errors: Error[] = []
  const fn = async (attempt: number) => {
    attempts.push([attempt, Date.now() - start])
    if (attempts.length > k) return `ok after ${k}`
    const error = new Error(`failure ${attempts.length}`)
    errors.push(error)
    throw error
  }
  const outcome = make(fn).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  )
  await vi.runAllTimersAsync()
  const settled = await outcome
  return { attempts, settled, at: Date.now() - start }
}

/** How the call settled; with `wrapped`, a rejection's cause stands for it. */
const settled = (o: Outcome, wrapped = false) => {
  if ('value' in o.settled) return o.settled
  const error = o.settled.error as Error
  return { error: ((wrapped ? error.cause : error) as Error).message }
}

const input = module('')
const output = run('retried.js', input).output!

test('the codemod writes the attempt number and p-retry defaults, Infinity included', () => {
  expect(output).toContain(
    "retry(async ({ attempt }) => fn(attempt), { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })",
  )
  expect(output).toContain("const { retry } = require('promisepilot')")
})

test.each([0, 3])('a function failing %i times: same attempts, delays and result', async (k) => {
  const before = await drive(load(input), k)
  const after = await drive(load(output), k)
  expect(after).toEqual(before)
  expect(before.settled).toEqual({ value: `ok after ${k}` })
  // 1 s, 2 s, 4 s between attempts.
  expect(before.attempts.map(([, at]) => at)).toEqual([0, 1000, 3000, 7000].slice(0, k + 1))
})

test('a function failing 11 times: the same 11 attempts and delays, then RetryError', async () => {
  const before = await drive(load(input), 11)
  const after = await drive(load(output), 11)
  // `maxDelay: Infinity` is accepted, and the ten delays (1 s doubling to 512 s) are p-retry's.
  expect(after.attempts).toEqual(before.attempts)
  expect(after.at).toBe(before.at)
  expect(before.attempts).toHaveLength(11)
  expect(before.at).toBe(1_023_000)
  // The documented difference (summary note): RetryError with p-retry's error as its cause.
  const error = (before.settled as { error: Error }).error
  expect(error.message).toBe('failure 11')
  const wrapped = (after.settled as { error: promisepilot.RetryError }).error
  expect(wrapped).toBeInstanceOf(promisepilot.RetryError)
  expect((wrapped.cause as Error).message).toBe('failure 11')
  expect(wrapped.attempts).toHaveLength(11)
})

test('any literal retries, minTimeout, maxTimeout and factor: the same attempts and delays', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0, max: 6 }),
      fc.integer({ min: 0, max: 2000 }),
      fc.option(fc.integer({ min: 1, max: 5000 }), { nil: undefined }),
      fc.integer({ min: 1, max: 4 }),
      fc.integer({ min: 0, max: 8 }),
      async (retries, minTimeout, maxTimeout, factor, k) => {
        const max = maxTimeout === undefined ? '' : `, maxTimeout: ${maxTimeout}`
        const code = module(
          `, { retries: ${retries}, minTimeout: ${minTimeout}${max}, factor: ${factor} }`,
        )
        const before = await drive(load(code), k)
        const after = await drive(load(run('retried.js', code).output!), k)
        expect(after.attempts).toEqual(before.attempts)
        expect(after.at).toBe(before.at)
        // A rejection becomes RetryError with p-retry's error as its cause (summary note).
        expect(settled(after, true)).toEqual(settled(before))
      },
    ),
    { numRuns: 60 },
  )
})
