import { describe, expect, it } from 'vitest'
import { createKeyedLimiter } from '../src/limiter/keyed'
import { tokenBucket } from '../src/limiter/token-bucket'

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

describe('keyed limiter memory', () => {
  it('returns the heap to its baseline (±5%) after 100 000 keys are created and dropped', async () => {
    const gc = await loadGc()
    const proc = (globalThis as unknown as { process: NodeLike }).process
    const heap = () => {
      for (let i = 0; i < 4; i++) gc()
      return proc.memoryUsage().heapUsed
    }
    let now = 0
    const clock = { now: () => now, setTimeout: () => 0, clearTimeout: () => {} }
    const keyed = createKeyedLimiter<string>({
      concurrency: 2,
      rate: tokenBucket({ capacity: 100, refillPerSec: 1 }),
      maxKeys: 1000,
      idleTimeout: 1000,
      clock,
    })
    const round = async () => {
      const runs: Promise<unknown>[] = []
      for (let i = 0; i < 100_000; i++) {
        const opts = i % 2 ? { signal: new AbortController().signal, priority: i % 5 } : {}
        // Keys are fresh strings each round; every key gets a few tasks.
        runs.push(keyed.run(`key-${now}-${i >> 2}`, async () => i, opts))
        if (i % 1000 === 999) keyed.get(`get-${now}-${i}`)
      }
      // Busy keys are kept beyond maxKeys.
      expect(keyed.size).toBeGreaterThan(20_000)
      await Promise.all(runs)
      await new Promise((resolve) => setTimeout(resolve, 0))
      // Once idle, LRU brings them back to maxKeys; idleTimeout drops the rest.
      expect(keyed.size).toBe(1000)
      now += 1000
      expect(keyed.size).toBe(0)
    }
    // A first full-size round grows V8 internals (JIT code, backing stores) once; measure after it.
    await round()
    const before = heap()
    await round()
    const after = heap()
    expect(Math.abs(after - before) / before).toBeLessThan(0.05)
  }, 60_000)
})
