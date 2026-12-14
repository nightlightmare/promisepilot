import { describe, expect, it } from 'vitest'
import type { RateStore } from '../../src/distributed/index'

/** A store under test and a way to let its clock move forward. */
export interface RateStoreSetup {
  store: RateStore
  /** Lets `ms` pass on the store's clock (a manual clock's `advance`, or a real sleep). */
  sleep(ms: number): Promise<void>
  /** The store's clock is exact (a manual clock): a `take` 1 ms before the returned wait refuses. */
  exact?: boolean
}

let seq = 0
/** A key no other test (or earlier run against the same server) has used. */
const fresh = () => `contract:${Date.now().toString(36)}:${++seq}:${Math.random().toString(36)}`

/**
 * The `RateStore` contract (ADR 33): `take(key, { limit, interval })` atomically records a start
 * and resolves `0` while fewer than `limit` starts were recorded for `key` in the last `interval`
 * ms, else records nothing and resolves the ms until a start may happen. Every store
 * (`memoryRateStore`, `@promisepilot/redis`) runs this suite. `setup` is called once per test.
 */
export function rateStoreContract(
  name: string,
  setup: () => RateStoreSetup | Promise<RateStoreSetup>,
): void {
  describe(`RateStore contract: ${name}`, () => {
    it('allows `limit` starts, then resolves a wait in (0, interval]', async () => {
      const { store } = await setup()
      const key = fresh()
      const rule = { limit: 3, interval: 1000 }
      for (let i = 0; i < 3; i++) expect(await store.take(key, rule)).toBe(0)
      const wait = await store.take(key, rule)
      expect(wait).toBeGreaterThan(0)
      expect(wait).toBeLessThanOrEqual(1000)
    })

    it('resolves an exact wait: a take after it succeeds', async () => {
      const { store, sleep, exact } = await setup()
      const key = fresh()
      const rule = { limit: 1, interval: 200 }
      expect(await store.take(key, rule)).toBe(0)
      await sleep(50)
      const wait = await store.take(key, rule)
      expect(wait).toBeGreaterThan(0)
      expect(wait).toBeLessThanOrEqual(200)
      if (exact) {
        expect(wait).toBe(150)
        await sleep(wait - 1)
        expect(await store.take(key, rule)).toBe(1)
        await sleep(1)
      } else await sleep(wait)
      expect(await store.take(key, rule)).toBe(0)
    })

    it('does not count refused takes', async () => {
      const { store, sleep } = await setup()
      const key = fresh()
      const rule = { limit: 2, interval: 100 }
      expect(await store.take(key, rule)).toBe(0)
      expect(await store.take(key, rule)).toBe(0)
      for (let i = 0; i < 5; i++) expect(await store.take(key, rule)).toBeGreaterThan(0)
      await sleep(100)
      expect(await store.take(key, rule)).toBe(0)
      expect(await store.take(key, rule)).toBe(0)
      expect(await store.take(key, rule)).toBeGreaterThan(0)
    })

    it('slides the window: a start expires `interval` ms after it was recorded', async () => {
      const { store, sleep, exact } = await setup()
      const key = fresh()
      const rule = { limit: 2, interval: 100 }
      expect(await store.take(key, rule)).toBe(0) // t = 0
      await sleep(60)
      expect(await store.take(key, rule)).toBe(0) // t = 60
      await sleep(40)
      // t = 100: the first start has expired, the second has not.
      expect(await store.take(key, rule)).toBe(0)
      const wait = await store.take(key, rule)
      expect(wait).toBeGreaterThan(0)
      expect(wait).toBeLessThanOrEqual(60)
      if (exact) expect(wait).toBe(60)
    })

    it('records at most `limit` starts out of concurrent takes', async () => {
      const { store } = await setup()
      const key = fresh()
      const rule = { limit: 4, interval: 1000 }
      const waits = await Promise.all(Array.from({ length: 12 }, () => store.take(key, rule)))
      expect(waits.filter((w) => w === 0)).toHaveLength(4)
      expect(waits.every((w) => w >= 0)).toBe(true)
    })

    it('keeps keys independent', async () => {
      const { store } = await setup()
      const a = fresh()
      const b = fresh()
      expect(await store.take(a, { limit: 1, interval: 1000 })).toBe(0)
      expect(await store.take(a, { limit: 1, interval: 1000 })).toBeGreaterThan(0)
      expect(await store.take(b, { limit: 1, interval: 1000 })).toBe(0)
      expect(await store.take(b, { limit: 2, interval: 50 })).toBe(0)
      expect(await store.take(b, { limit: 2, interval: 50 })).toBeGreaterThan(0)
    })
  })
}
