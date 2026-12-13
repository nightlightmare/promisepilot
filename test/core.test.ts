import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultClock } from '../src/core/clock'
import {
  AbortError,
  QueueClearedError,
  RetryError,
  StopRetry,
  TimeoutError,
  toAbortError,
} from '../src/core/errors'
import { anySignal, onAbort, throwIfAborted } from '../src/core/signals'
import { sleep } from '../src/core/sleep'
import { createTestClock, settle } from './helpers/clock'

describe('errors', () => {
  it('have stable names and are Error instances', () => {
    expect(new AbortError().name).toBe('AbortError')
    expect(new TimeoutError().name).toBe('TimeoutError')
    expect(new StopRetry().name).toBe('StopRetry')
    expect(new QueueClearedError().name).toBe('QueueClearedError')
    const attempts = [{ error: new Error('x'), at: 1 }]
    const retryError = new RetryError(attempts)
    expect(retryError.name).toBe('RetryError')
    expect(retryError.attempts).toBe(attempts)
    expect(retryError.cause).toBe(attempts[0]?.error)
    expect(retryError.message).toMatch(/1 attempt/)
    for (const e of [new AbortError(), new TimeoutError(), new StopRetry(), retryError]) {
      expect(e).toBeInstanceOf(Error)
    }
  })

  it('accept a message and a cause', () => {
    const cause = new Error('root')
    const e = new StopRetry('stop', { cause })
    expect(e.message).toBe('stop')
    expect(e.cause).toBe(cause)
    expect(new TimeoutError('slow').message).toBe('slow')
  })

  it('toAbortError wraps foreign reasons and passes ours through', () => {
    const c = new AbortController()
    c.abort('why')
    const wrapped = toAbortError(c.signal)
    expect(wrapped).toBeInstanceOf(AbortError)
    expect(wrapped.cause).toBe('why')

    const own = new TimeoutError()
    const c2 = new AbortController()
    c2.abort(own)
    expect(toAbortError(c2.signal)).toBe(own)
  })
})

describe('defaultClock', () => {
  it('uses the global timers', async () => {
    const t0 = defaultClock.now()
    expect(Math.abs(t0 - Date.now())).toBeLessThan(50)
    await new Promise<void>((resolve) => defaultClock.setTimeout(resolve, 1))
    const fn = vi.fn<() => void>()
    const id = defaultClock.setTimeout(fn, 1)
    defaultClock.clearTimeout(id)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(fn).not.toHaveBeenCalled()
  })
})

describe('signals', () => {
  it('throwIfAborted throws AbortError only when aborted', () => {
    expect(() => throwIfAborted(undefined)).not.toThrow()
    const c = new AbortController()
    expect(() => throwIfAborted(c.signal)).not.toThrow()
    c.abort()
    expect(() => throwIfAborted(c.signal)).toThrow(AbortError)
  })

  it('onAbort calls back once and dispose removes the listener', () => {
    const c = new AbortController()
    const cb = vi.fn<() => void>()
    const add = vi.spyOn(c.signal, 'addEventListener')
    const remove = vi.spyOn(c.signal, 'removeEventListener')
    const dispose = onAbort(c.signal, cb)
    c.abort()
    c.signal.dispatchEvent(new Event('abort'))
    expect(cb).toHaveBeenCalledTimes(1)
    dispose()
    expect(add).toHaveBeenCalledTimes(1)
    expect(remove.mock.calls.length).toBeGreaterThanOrEqual(1)

    const c2 = new AbortController()
    const cb2 = vi.fn<() => void>()
    onAbort(c2.signal, cb2)()
    c2.abort()
    expect(cb2).not.toHaveBeenCalled()
    expect(onAbort(undefined, cb2)).toBeTypeOf('function')
  })

  describe.each([
    ['native AbortSignal.any', false],
    ['fallback', true],
  ])('anySignal (%s)', (_, fallback) => {
    const original = AbortSignal.any
    afterEach(() => {
      AbortSignal.any = original
    })
    const setup = () => {
      if (fallback) (AbortSignal as { any?: unknown }).any = undefined
    }

    it('aborts when any source aborts, with its reason', () => {
      setup()
      const a = new AbortController()
      const b = new AbortController()
      const { signal, dispose } = anySignal(a.signal, undefined, b.signal)
      expect(signal.aborted).toBe(false)
      b.abort('b')
      expect(signal.aborted).toBe(true)
      expect(signal.reason).toBe('b')
      a.abort('a')
      expect(signal.reason).toBe('b')
      dispose()
    })

    it('is aborted immediately if a source already is', () => {
      setup()
      const a = new AbortController()
      a.abort('early')
      const { signal, dispose } = anySignal(new AbortController().signal, a.signal)
      expect(signal.aborted).toBe(true)
      expect(signal.reason).toBe('early')
      dispose()
    })

    it('never aborts without sources', () => {
      setup()
      const { signal, dispose } = anySignal()
      expect(signal.aborted).toBe(false)
      dispose()
    })

    it('stops following sources after dispose', () => {
      setup()
      const a = new AbortController()
      const { signal, dispose } = anySignal(a.signal)
      dispose()
      dispose()
      a.abort()
      // Native AbortSignal.any keeps following; the fallback has detached.
      expect(signal.aborted).toBe(!fallback)
    })
  })

  it('fallback removes every listener it adds', () => {
    const original = AbortSignal.any
    ;(AbortSignal as { any?: unknown }).any = undefined
    try {
      const a = new AbortController()
      const add = vi.spyOn(a.signal, 'addEventListener')
      const remove = vi.spyOn(a.signal, 'removeEventListener')
      for (let i = 0; i < 100; i++) anySignal(a.signal).dispose()
      const b = new AbortController()
      const r = anySignal(a.signal, b.signal)
      b.abort()
      r.dispose()
      expect(add.mock.calls.length).toBe(remove.mock.calls.length)
    } finally {
      AbortSignal.any = original
    }
  })
})

describe('sleep', () => {
  it('resolves after the given time', async () => {
    const clock = createTestClock()
    const r = settle(sleep(100, { clock }))
    await clock.advance(99)
    expect(r.state).toBe('pending')
    await clock.advance(1)
    expect(r.state).toBe('fulfilled')
  })

  it('works with the default clock', async () => {
    await expect(sleep(1)).resolves.toBeUndefined()
  })

  it('rejects with AbortError when aborted before start, and schedules nothing', async () => {
    const clock = createTestClock()
    const c = new AbortController()
    c.abort()
    await expect(sleep(100, { signal: c.signal, clock })).rejects.toBeInstanceOf(AbortError)
    expect(clock.timers).toBe(0)
  })

  it('rejects immediately when aborted while waiting and clears its timer', async () => {
    const clock = createTestClock()
    const c = new AbortController()
    const r = settle(sleep(100, { signal: c.signal, clock }))
    await clock.advance(50)
    c.abort('stop')
    await clock.advance(0)
    expect(r.state).toBe('rejected')
    expect(r.error).toBeInstanceOf(AbortError)
    expect((r.error as AbortError).cause).toBe('stop')
    expect(clock.timers).toBe(0)
  })

  it('ignores an abort after it resolved', async () => {
    const clock = createTestClock()
    const c = new AbortController()
    const r = settle(sleep(10, { signal: c.signal, clock }))
    await clock.advance(10)
    c.abort()
    await clock.advance(0)
    expect(r.state).toBe('fulfilled')
  })
})
