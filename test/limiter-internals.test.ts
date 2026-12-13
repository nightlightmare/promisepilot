import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { pop, push, remove, type HeapNode } from '../src/limiter/heap'
import { slidingWindow } from '../src/limiter/window'

const node = (p: number, s: number): HeapNode => ({ p, s, i: -1 })

describe('heap', () => {
  it('pops by priority (higher first), FIFO on equal priority', () => {
    const heap: HeapNode[] = []
    const nodes = [node(0, 0), node(1, 1), node(0, 2), node(2, 3), node(1, 4)]
    for (const n of nodes) push(heap, n)
    const order: number[] = []
    for (let n = pop(heap); n; n = pop(heap)) order.push(n.s)
    expect(order).toEqual([3, 1, 4, 0, 2])
    expect(pop(heap)).toBeUndefined()
  })

  it('removes arbitrary nodes and keeps the order', () => {
    const heap: HeapNode[] = []
    const nodes = [node(5, 0), node(3, 1), node(4, 2), node(1, 3), node(2, 4)]
    for (const n of nodes) push(heap, n)
    expect(remove(heap, nodes[2]!)).toBe(true)
    expect(remove(heap, nodes[2]!)).toBe(false)
    expect(nodes[2]!.i).toBe(-1)
    expect(remove(heap, nodes[4]!)).toBe(true)
    expect(heap.map((n) => n.i)).toEqual([0, 1, 2])
    const order: number[] = []
    for (let n = pop(heap); n; n = pop(heap)) order.push(n.s)
    expect(order).toEqual([0, 1, 3])
  })

  it('matches a stable sort under random pushes, pops and removals', () => {
    const op = fc.oneof(
      fc.record({ t: fc.constant('push' as const), p: fc.integer({ min: -3, max: 3 }) }),
      fc.record({ t: fc.constant('pop' as const) }),
      fc.record({ t: fc.constant('remove' as const), k: fc.nat() }),
    )
    fc.assert(
      fc.property(fc.array(op, { maxLength: 200 }), (ops) => {
        const heap: HeapNode[] = []
        let model: HeapNode[] = []
        let seq = 0
        // oxlint-disable-next-line unicorn/no-array-sort -- sorts a copy; toSorted is ES2023
        const sorted = () => model.slice().sort((a, b) => b.p - a.p || a.s - b.s)
        // Collected, compared once at the end: [actual, expected] per step.
        const popped: [number | undefined, number | undefined][] = []
        const removed: boolean[] = []
        const indexes: boolean[] = []
        for (const o of ops) {
          if (o.t === 'push') {
            const n = node(o.p, seq++)
            push(heap, n)
            model.push(n)
          } else if (o.t === 'pop') {
            const want = sorted()[0]
            popped.push([pop(heap)?.s, want?.s])
            model = model.filter((n) => n !== want)
          } else if (model.length) {
            const victim = model[o.k % model.length]!
            removed.push(remove(heap, victim))
            model = model.filter((n) => n !== victim)
          }
          indexes.push(heap.length === model.length && heap.every((n, i) => n.i === i))
        }
        expect(popped.filter(([a, b]) => a !== b)).toEqual([])
        expect(removed.every(Boolean)).toBe(true)
        expect(indexes.every(Boolean)).toBe(true)
        const rest: number[] = []
        for (let n = pop(heap); n; n = pop(heap)) rest.push(n.s)
        expect(rest).toEqual(sorted().map((n) => n.s))
      }),
    )
  })
})

describe('sliding window', () => {
  it('allows `limit` starts per interval; a start is counted only when allowed', () => {
    const take = slidingWindow({ limit: 2, interval: 100 })(0)
    expect(take(0)).toBe(0)
    expect(take(10)).toBe(0)
    expect(take(20)).toBe(80)
    expect(take(20)).toBe(80)
    expect(take(100)).toBe(0)
    expect(take(100)).toBe(10)
    expect(take(110)).toBe(0)
    expect(take(210)).toBe(0)
    expect(take(210)).toBe(0)
  })

  it('is a spec: every call creates fresh state', () => {
    const spec = slidingWindow({ limit: 1, interval: 100 })
    const a = spec(0)
    const b = spec(0)
    expect(a(0)).toBe(0)
    expect(a(0)).toBe(100)
    expect(b(0)).toBe(0)
  })

  it('never lets more than `limit` starts fall into any window of `interval`', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 50 }),
        fc.array(fc.integer({ min: 0, max: 20 }), { maxLength: 100 }),
        (limit, interval, gaps) => {
          const take = slidingWindow({ limit, interval })(0)
          const starts: number[] = []
          let now = 0
          for (const gap of gaps) {
            now += gap
            for (let wait = take(now); wait > 0; wait = take(now)) now += wait
            starts.push(now)
          }
          for (const s of starts) {
            expect(starts.filter((t) => t >= s && t < s + interval).length).toBeLessThanOrEqual(
              limit,
            )
          }
        },
      ),
    )
  })
})
