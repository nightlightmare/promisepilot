import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { memoizeAsync } from '../src/cache/memoize'
import type { Clock } from '../src/core/clock'
import { AbortError } from '../src/core/errors'
import { createTestClock } from './helpers/clock'
import { MemoizeModel, type ModelCall } from './helpers/memoize-model'

const KEYS = 3

interface Op {
  at: number
  kind: 'call' | 'delete' | 'clear'
  key: number
  signal: 'none' | 'live'
  /** When the caller's signal aborts (absolute time); may be before the call. */
  abortAt: number | undefined
}

interface Outcome {
  duration: number
  ok: boolean
}

const op = fc.record({
  at: fc.integer({ min: 0, max: 60 }),
  kind: fc.constantFrom<Op['kind']>('call', 'call', 'call', 'call', 'call', 'delete', 'clear'),
  key: fc.integer({ min: 0, max: KEYS - 1 }),
  signal: fc.constantFrom<Op['signal']>('none', 'live', 'live'),
  abortAt: fc.option(fc.integer({ min: 0, max: 80 }), { nil: undefined }),
})
const ms = fc.oneof(fc.integer({ min: 0, max: 30 }), fc.constant(Infinity))

/** Runs the ops against the real memoized function on a manual clock; returns its log. */
async function runReal(
  ops: Op[],
  outcomes: Outcome[],
  opts: { ttl: number; staleWhileRevalidate: number; maxKeys: number },
) {
  const clock = createTestClock()
  // memoizeAsync gets a clock without timers: scheduling one fails the test.
  const noTimers: Clock = {
    now: () => clock.now(),
    setTimeout: () => {
      throw new Error('memoizeAsync scheduled a timer')
    },
    clearTimeout: () => {
      throw new Error('memoizeAsync cleared a timer')
    },
  }
  const log: string[] = []
  const at = () => clock.now()
  /** Per key, the ids of calls of `fn` that are still the key's call. */
  const attached = new Map<number, Set<number>>()
  const valueOf = new Map<string, { key: number; at: number }>()
  const violations: string[] = []
  let calls = 0
  const fn = (key: number, signal: AbortSignal) => {
    const id = calls++
    log.push(`${at()} fn ${id} key ${key}`)
    const mine = attached.get(key) ?? new Set()
    if (mine.size) violations.push(`two calls in flight for key ${key}`)
    attached.set(key, mine.add(id))
    signal.addEventListener('abort', () => {
      mine.delete(id)
      log.push(`${at()} abort fn ${id}`)
    })
    const o = outcomes[id % outcomes.length]!
    return new Promise<string>((resolve, reject) =>
      clock.setTimeout(() => {
        mine.delete(id)
        if (!o.ok) return reject(new Error(`e${id}`))
        valueOf.set(`v${id}`, { key, at: at() })
        resolve(`v${id}`)
      }, o.duration),
    )
  }
  const m = memoizeAsync(fn, { ...opts, clock: noTimers })
  const life = opts.ttl + opts.staleWhileRevalidate
  const settled = new Map<number, number>()
  for (const [i, o] of ops.entries()) {
    const c = new AbortController()
    clock.setTimeout(() => {
      for (let k = 0; k < KEYS; k++) log.push(`${at()} status ${k} ${String(m.status(k))}`)
      if (o.kind == 'delete') {
        attached.get(o.key)?.clear()
        return m.delete(o.key)
      }
      if (o.kind == 'clear') {
        for (const s of attached.values()) s.clear()
        return m.clear()
      }
      const start = at()
      const p = o.signal == 'live' ? m(o.key, c.signal) : m(o.key)
      log.push(`${at()} size ${m.size}`)
      p.then(
        (v) => {
          settled.set(i, (settled.get(i) ?? 0) + 1)
          log.push(`${at()} caller ${i} value ${v}`)
          // A value fn produced for this key, at most ttl + staleWhileRevalidate ms old.
          const made = valueOf.get(v)!
          if (made.key != o.key) violations.push(`caller ${i} got another key's value`)
          if (!(made.at >= start || start - made.at < life)) violations.push(`caller ${i}: too old`)
        },
        (error: unknown) => {
          settled.set(i, (settled.get(i) ?? 0) + 1)
          log.push(
            `${at()} caller ${i} ${error instanceof AbortError ? 'AbortError' : `error ${(error as Error).message}`}`,
          )
        },
      )
    }, o.at)
    if (o.kind == 'call' && o.signal == 'live' && o.abortAt !== undefined)
      clock.setTimeout(() => c.abort(), o.abortAt)
  }
  await clock.advance(1000)
  for (let k = 0; k < KEYS; k++) log.push(`end status ${k} ${String(m.status(k))}`)
  log.push(`end size ${m.size}`)
  return { log, violations, settled, timers: clock.timers }
}

/** Runs the same ops through the reference model, with the manual clock's event order. */
function runModel(
  ops: Op[],
  outcomes: Outcome[],
  opts: { ttl: number; staleWhileRevalidate: number; maxKeys: number },
) {
  // Events fire by time, then by scheduling order, like the manual clock's timers.
  const queue: { at: number; seq: number; run: () => void }[] = []
  let seq = 0
  let now = 0
  const schedule = (at: number, run: () => void) => queue.push({ at, seq: seq++, run })
  const model = new MemoizeModel(opts, (call: ModelCall, t: number) => {
    const o = outcomes[call.id % outcomes.length]!
    schedule(t + o.duration, () => model.settle(call, o.ok, now))
  })
  const aborted = new Set<number>()
  let overfull = 0
  for (const [i, o] of ops.entries()) {
    schedule(o.at, () => {
      for (let k = 0; k < KEYS; k++) model.log.push(`${now} status ${k} ${model.status(k, now)}`)
      if (o.kind == 'delete') return model.delete(o.key, now)
      if (o.kind == 'clear') return model.clear(now)
      model.call(i, o.key, o.signal == 'none' ? 'none' : aborted.has(i) ? 'aborted' : 'live', now)
      model.log.push(`${now} size ${model.size(now)}`)
      if (model.settledCount() > opts.maxKeys) overfull++
    })
    if (o.kind == 'call' && o.signal == 'live' && o.abortAt !== undefined) {
      schedule(o.abortAt, () => {
        aborted.add(i)
        model.abort(i, now)
      })
    }
  }
  for (;;) {
    let next: (typeof queue)[number] | undefined
    for (const e of queue)
      if (!next || e.at < next.at || (e.at == next.at && e.seq < next.seq)) next = e
    if (!next) break
    queue.splice(queue.indexOf(next), 1)
    now = next.at
    next.run()
  }
  now = 1000
  for (let k = 0; k < KEYS; k++) model.log.push(`end status ${k} ${model.status(k, now)}`)
  model.log.push(`end size ${model.size(now)}`)
  return { log: model.log, overfull }
}

describe('memoizeAsync: model-based properties', () => {
  it('behaves as the reference model: one call per key, bounded staleness, every caller settles once', async () => {
    await fc.assert(
      fc.asyncProperty(
        ms,
        ms,
        fc.oneof(fc.integer({ min: 1, max: 4 }), fc.constant(Infinity)),
        fc.array(op, { maxLength: 30 }),
        fc.array(fc.record({ duration: fc.integer({ min: 0, max: 30 }), ok: fc.boolean() }), {
          minLength: 1,
          maxLength: 10,
        }),
        async (ttl, staleWhileRevalidate, maxKeys, ops: Op[], outcomes: Outcome[]) => {
          const opts = { ttl, staleWhileRevalidate, maxKeys }
          const real = await runReal(ops, outcomes, opts)
          const model = runModel(ops, outcomes, opts)
          expect(real.violations).toEqual([])
          expect(model.overfull).toBe(0)
          expect(real.timers).toBe(0)
          // Every caller settles exactly once.
          const callers = [...ops.keys()].filter((i) => ops[i]!.kind == 'call')
          expect(callers.map((i) => real.settled.get(i))).toEqual(callers.map(() => 1))
          // Same calls of fn, shared-signal aborts, caller outcomes, statuses and sizes.
          // oxlint-disable-next-line unicorn/no-array-sort -- sorts a copy; toSorted is ES2023
          expect([...real.log].sort()).toEqual([...model.log].sort())
        },
      ),
      { numRuns: 500 },
    )
  })
})
