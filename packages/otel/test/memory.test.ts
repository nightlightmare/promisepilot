import { BasicTracerProvider } from '@opentelemetry/sdk-trace-base'
import { observeRetry } from 'promisepilot/observe'
import { afterAll, describe, expect, it } from 'vitest'
import { otelObserver } from '../src/index'
import { setup } from './helpers'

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

const env = setup()
afterAll(() => env.teardown())

describe('otelObserver memory', () => {
  it('returns the heap to its baseline (±5%) after 100 000 operations', async () => {
    const gc = await loadGc()
    const proc = (globalThis as unknown as { process: NodeLike }).process
    const heap = () => {
      for (let i = 0; i < 4; i++) gc()
      return proc.memoryUsage().heapUsed
    }
    // A recording tracer with no processor: spans are built and ended, then dropped.
    const tracer = new BasicTracerProvider().getTracer('memory')
    const otel = otelObserver({ tracer })
    const retry = observeRetry(otel)
    const once = async () => {
      const runs: Promise<unknown>[] = []
      for (let i = 0; i < 100_000; i++) {
        // Every fourth operation fails its first attempt and retries once.
        runs.push(
          retry(
            async ({ attempt }) => {
              if (i % 4 == 0 && attempt == 1) throw new Error('flaky')
              return i
            },
            { minDelay: 0, maxDelay: 0 },
          ),
        )
      }
      const results = await Promise.allSettled(runs)
      expect(results.every((r) => r.status == 'fulfilled')).toBe(true)
    }
    // A first full-size round grows V8 internals (JIT code, backing stores) once; measure after it.
    await once()
    const before = heap()
    await once()
    const after = heap()
    expect(Math.abs(after - before) / before).toBeLessThan(0.05)
  }, 120_000)
})
