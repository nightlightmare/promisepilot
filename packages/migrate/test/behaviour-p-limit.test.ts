import * as fc from 'fast-check'
import pLimit from 'p-limit'
import * as promisepilot from 'promisepilot'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { run } from './helpers'

// The trickiest p-limit mapping (design Q47, Q58): `limit.map(items, mapper)` becomes
// `Promise.all(Array.from(items, (item, index) => limit.run(() => mapper(item, index))))`. The
// test runs the codemod on a module, evaluates the input with the real p-limit and the output
// with the workspace promisepilot, and compares the results, the finish times and the maximum
// concurrency, with other tasks sharing the same limiter before and after the map.

const input = `const pLimit = require('p-limit')

module.exports = (concurrency) => {
  const limit = pLimit(concurrency)
  return {
    map: (items, mapper) => limit.map(items, mapper),
    task: (fn) => limit(fn),
  }
}
`

interface Limited {
  map(
    items: Iterable<number>,
    mapper: (item: number, index: number) => Promise<string>,
  ): Promise<string[]>
  task(fn: () => Promise<string>): Promise<string>
}

const load = (code: string): ((concurrency: number) => Limited) => {
  const modules: Record<string, unknown> = { 'p-limit': pLimit, promisepilot }
  const module = { exports: undefined as unknown }
  new Function('require', 'module', code)((name: string) => modules[name], module)
  return module.exports as (concurrency: number) => Limited
}

const output = run('limited.js', input).output!

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

interface Scenario {
  concurrency: number
  /** How long each mapped item takes. */
  items: number[]
  /** How long each other task queued before the map takes. */
  before: number[]
  /** How long each other task queued right after the map takes. */
  after: number[]
}

/** Runs a scenario; resolves with every result, when it settled, and the maximum concurrency. */
async function drive(make: (concurrency: number) => Limited, s: Scenario) {
  const limited = make(s.concurrency)
  const start = Date.now()
  let active = 0
  let max = 0
  const work = async (label: string, duration: number) => {
    max = Math.max(max, ++active)
    await new Promise((r) => setTimeout(r, duration))
    active--
    return label
  }
  const timed = <T>(p: Promise<T>) => p.then((value) => [value, Date.now() - start] as const)
  const tasks = (prefix: string, durations: number[]) =>
    durations.map((d, i) => timed(limited.task(() => work(`${prefix}${i}`, d))))

  const first = tasks('before', s.before)
  const mapped = timed(
    limited.map(new Set(s.items.map((_, i) => i)), (item, index) =>
      work(`item${item}@${index}`, s.items[index]!),
    ),
  )
  const last = tasks('after', s.after)
  // Until no timer is left: a fixed advance can end with a 0 ms timer still queued (concurrency 1,
  // tasks of 0 ms), and the awaits below would then never settle.
  await vi.runAllTimersAsync()
  return { results: await Promise.all([...first, mapped, ...last]), max }
}

test('the codemod writes the Array.from form', () => {
  expect(output).toContain(
    'map: (items, mapper) => Promise.all(Array.from(items, (item, index) => limit.run(() => mapper(item, index))))',
  )
  expect(output).toContain('task: (fn) => limit.run(() => fn())')
  expect(output).toContain("const { createLimiter } = require('promisepilot')")
})

test('a fixed scenario gets the same results, times and maximum concurrency', async () => {
  const scenario = { concurrency: 2, items: [30, 10, 20, 5], before: [15], after: [10, 40] }
  const before = await drive(load(input), scenario)
  const after = await drive(load(output), scenario)
  expect(after).toEqual(before)
  expect(before.max).toBe(2)
  expect(before.results[1]![0]).toEqual(['item0@0', 'item1@1', 'item2@2', 'item3@3'])
})

test('any scenario gets the same results, times and maximum concurrency', async () => {
  const durations = fc.array(fc.integer({ min: 0, max: 50 }), { maxLength: 6 })
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        concurrency: fc.integer({ min: 1, max: 4 }),
        items: durations,
        before: durations,
        after: durations,
      }),
      async (scenario) => {
        const before = await drive(load(input), scenario)
        const after = await drive(load(output), scenario)
        expect(after).toEqual(before)
        expect(before.max).toBeLessThanOrEqual(scenario.concurrency)
      },
    ),
    { numRuns: 80 },
  )
})
