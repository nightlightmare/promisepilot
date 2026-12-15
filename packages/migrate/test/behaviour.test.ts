import * as fc from 'fast-check'
import pDebounce from 'p-debounce'
import * as promisepilot from 'promisepilot'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { run } from './helpers'

// The trickiest p-debounce mapping (design Q49, Q58): `pDebounce(fn, wait, { before: true })`
// becomes `debounceAsync(fn, wait, { leading: true, trailing: false })`. The test runs the
// codemod on a module, evaluates the input with the real p-debounce and the output with the
// workspace promisepilot, and compares what every call resolves with, and when.

const input = `const pDebounce = require('p-debounce')

module.exports = (fn, wait) => pDebounce(async (value) => fn(value), wait, { before: true })
`

type Make = (fn: (value: number) => Promise<number>, wait: number) => (v: number) => Promise<number>

const load = (code: string): Make => {
  const modules: Record<string, unknown> = { 'p-debounce': pDebounce, promisepilot }
  const module = { exports: undefined as unknown }
  new Function('require', 'module', code)((name: string) => modules[name], module)
  return module.exports as Make
}

const output = run('debounced.js', input).output!

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/** Calls the debounced function after each gap; resolves with `[value, time]` per call. */
async function drive(make: Make, gaps: number[], wait: number, duration: number) {
  const start = Date.now()
  const fn = async (value: number) => {
    await new Promise((r) => setTimeout(r, duration))
    return value
  }
  const debounced = make(fn, wait)
  const results: Promise<[number, number]>[] = []
  for (const [i, gap] of gaps.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- each call happens after its gap
    await vi.advanceTimersByTimeAsync(gap)
    results.push(debounced(i).then((value) => [value, Date.now() - start]))
  }
  await vi.advanceTimersByTimeAsync(10 * wait + duration)
  return Promise.all(results)
}

test('the codemod writes the leading-edge options', () => {
  expect(output).toContain(
    'debounceAsync(async (value) => fn(value), wait, { leading: true, trailing: false })',
  )
  expect(output).toContain("const { debounceAsync } = require('promisepilot')")
})

test('a fixed sequence of calls gets the same results at the same times', async () => {
  const gaps = [0, 30, 30, 150, 10, 300]
  const before = await drive(load(input), gaps, 100, 20)
  const after = await drive(load(output), gaps, 100, 20)
  expect(after).toEqual(before)
  // Calls 0–2 form one burst led by call 0, calls 3–4 another led by 3, call 5 is alone.
  expect(before.map(([value]) => value)).toEqual([0, 0, 0, 3, 3, 5])
})

test('any call sequence gets the same results while fn is faster than wait', async () => {
  // A slower fn would overlap the next burst: debounceAsync then aborts the older invocation and
  // gives its callers the newer result, the documented difference (summary note).
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.integer({ min: 0, max: 250 }), { minLength: 1, maxLength: 12 }),
      fc.integer({ min: 1, max: 200 }),
      fc.nat(),
      async (gaps, wait, d) => {
        const duration = d % wait
        const before = await drive(load(input), gaps, wait, duration)
        const after = await drive(load(output), gaps, wait, duration)
        expect(after).toEqual(before)
      },
    ),
    { numRuns: 60 },
  )
})
