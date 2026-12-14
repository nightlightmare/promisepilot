import { describe, expect, it } from 'vitest'
import type { Clock } from '../src/core/clock'
import { createDistributedLimiter, memoryRateStore } from '../src/distributed/index'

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

/** A clock whose timers fire on the next microtask, moving time to their due time. */
function jumpingClock(): Clock & { jump(ms: number): void } {
  let now = 0
  const cleared = new Set<unknown>()
  let seq = 0
  return {
    now: () => now,
    jump: (ms) => void (now += ms),
    setTimeout(fn, ms) {
      const id = ++seq
      const at = now + ms
      queueMicrotask(() => {
        if (cleared.delete(id)) return
        now = Math.max(now, at)
        fn()
      })
      return id
    },
    clearTimeout(id) {
      cleared.add(id)
    },
  }
}

describe('distributed limiter memory', () => {
  it('returns the heap to its baseline (±5%) after 100 000 tasks over 25 000 keys', async () => {
    const gc = await loadGc()
    const proc = (globalThis as unknown as { process: NodeLike }).process
    const heap = () => {
      for (let i = 0; i < 4; i++) gc()
      return proc.memoryUsage().heapUsed
    }
    const clock = jumpingClock()
    const store = memoryRateStore({ clock })
    const limiter = createDistributedLimiter({ store, limit: 2, interval: 10, clock })
    let round = 0
    const once = async () => {
      round++
      const runs: Promise<unknown>[] = []
      const ctrls: AbortController[] = []
      for (let i = 0; i < 100_000; i++) {
        const c = new AbortController()
        if (i % 3 === 0) ctrls.push(c)
        // Fresh keys every round; every key gets four tasks, two of which wait for the window.
        runs.push(
          limiter.run(`key-${round}-${i >> 2}`, async () => i, i % 2 ? { signal: c.signal } : {}),
        )
      }
      for (const c of ctrls.splice(0, ctrls.length >> 1)) c.abort()
      const results = await Promise.allSettled(runs)
      expect(results.filter((r) => r.status === 'fulfilled').length).toBeGreaterThan(80_000)
      // Every key's window has passed: the next take drops all of them from the store.
      clock.jump(1000)
      expect(await store.take('sweep', { limit: 1, interval: 1 })).toBe(0)
    }
    // A first full-size round grows V8 internals (JIT code, backing stores) once; measure after it.
    await once()
    const before = heap()
    await once()
    const after = heap()
    expect(Math.abs(after - before) / before).toBeLessThan(0.05)
  }, 120_000)
})
