import { describe, expect, it } from 'vitest'
import { memoizeAsync } from '../src/cache/memoize'

interface NodeLike {
  memoryUsage(): { heapUsed: number }
}

// `--expose-gc` at runtime: works inside Vitest workers without extra CLI flags.
const loadGc = async (): Promise<() => void> => {
  const v8: { setFlagsFromString(flags: string): void } = await import('node:v8' as string)
  const vm: { runInNewContext(code: string): () => void } = await import('node:vm' as string)
  v8.setFlagsFromString('--expose-gc')
  return vm.runInNewContext('gc')
}

describe('memoizeAsync memory', () => {
  it('returns the heap to its baseline (±5%) after 100 000 distinct keys with maxKeys: 1000', async () => {
    const gc = await loadGc()
    const proc = (globalThis as unknown as { process: NodeLike }).process
    const heap = () => {
      for (let i = 0; i < 4; i++) gc()
      return proc.memoryUsage().heapUsed
    }
    let now = 0
    const clock = { now: () => now, setTimeout: () => 0, clearTimeout: () => {} }
    const m = memoizeAsync(
      async (k: string, _signal: AbortSignal) => ({ k, data: Array.from({ length: 8 }) }),
      {
        maxKeys: 1000,
        ttl: 1000,
        staleWhileRevalidate: 1000,
        clock,
      },
    )
    const round = async () => {
      // Fresh keys each round, in chunks; some callers bring a signal of their own.
      for (let chunk = 0; chunk < 100; chunk++) {
        const calls: Promise<unknown>[] = []
        for (let i = 0; i < 1000; i++) {
          const k = `key-${now}-${chunk}-${i}`
          calls.push(i % 2 ? m(k, new AbortController().signal) : m(k))
        }
        // oxlint-disable-next-line no-await-in-loop -- one chunk at a time
        await Promise.all(calls)
      }
      expect(m.size).toBe(1000)
      now += 2000
      expect(m.size).toBe(0)
    }
    // A first full-size round grows V8 internals (JIT code, backing stores) once; measure after it.
    await round()
    const before = heap()
    await round()
    const after = heap()
    expect(Math.abs(after - before) / before).toBeLessThan(0.05)
  }, 60_000)
})
