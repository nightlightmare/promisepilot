import { describe, expect, it, vi } from 'vitest'
import { AbortError, TimeoutError } from '../src/core/errors'
import { withTimeout } from '../src/timeout'
import { createTestClock, settle } from './helpers/clock'

const never = <T>() => new Promise<T>(() => {})

describe('withTimeout', () => {
  it('resolves with the task value before the deadline and clears its timer', async () => {
    const clock = createTestClock()
    await expect(withTimeout(Promise.resolve(42), 100, { clock })).resolves.toBe(42)
    await expect(withTimeout(async () => 'fn', 100, { clock })).resolves.toBe('fn')
    expect(clock.timers).toBe(0)
  })

  it('rejects with TimeoutError when the deadline passes', async () => {
    const clock = createTestClock()
    const r = settle(withTimeout(never(), 100, { clock, message: 'too slow' }))
    await clock.advance(99)
    expect(r.state).toBe('pending')
    await clock.advance(1)
    expect(r.state).toBe('rejected')
    expect(r.error).toBeInstanceOf(TimeoutError)
    expect((r.error as Error).message).toBe('too slow')
  })

  it('aborts the signal passed to a task function on timeout', async () => {
    const clock = createTestClock()
    let seen: AbortSignal | undefined
    const r = settle(
      withTimeout(
        (signal) => {
          seen = signal
          return never()
        },
        50,
        { clock },
      ),
    )
    await clock.advance(50)
    expect(seen?.aborted).toBe(true)
    expect(seen?.reason).toBeInstanceOf(TimeoutError)
    expect(r.error).toBe(seen?.reason)
  })

  it("rethrows the task's own error unwrapped", async () => {
    const clock = createTestClock()
    const boom = new Error('boom')
    await expect(withTimeout(Promise.reject(boom), 100, { clock })).rejects.toBe(boom)
    await expect(
      withTimeout(
        () => {
          throw boom
        },
        100,
        { clock },
      ),
    ).rejects.toBe(boom)
    expect(clock.timers).toBe(0)
  })

  it('rejects with AbortError and never calls the task when aborted before start', async () => {
    const clock = createTestClock()
    const c = new AbortController()
    c.abort()
    const task = vi.fn<(signal: AbortSignal) => Promise<number>>(async () => 1)
    await expect(withTimeout(task, 100, { signal: c.signal, clock })).rejects.toBeInstanceOf(
      AbortError,
    )
    expect(task).not.toHaveBeenCalled()
    // A rejected promise task must not become an unhandled rejection.
    await expect(
      withTimeout(Promise.reject(new Error('late')), 100, { signal: c.signal, clock }),
    ).rejects.toBeInstanceOf(AbortError)
    expect(clock.timers).toBe(0)
  })

  it('rejects immediately and aborts the task when aborted while running', async () => {
    const clock = createTestClock()
    const c = new AbortController()
    let seen: AbortSignal | undefined
    let rejectTask: (e: unknown) => void = Function.prototype as (e: unknown) => void
    const r = settle(
      withTimeout(
        (signal) => {
          seen = signal
          return new Promise((_, reject) => (rejectTask = reject))
        },
        100,
        { signal: c.signal, clock },
      ),
    )
    await clock.advance(10)
    c.abort('user')
    await clock.advance(0)
    expect(r.state).toBe('rejected')
    expect(r.error).toBeInstanceOf(AbortError)
    expect((r.error as AbortError).cause).toBe('user')
    expect(seen?.aborted).toBe(true)
    expect(clock.timers).toBe(0)
    rejectTask(new Error('after abort'))
    await clock.advance(0)
    expect(r.error).toBeInstanceOf(AbortError)
  })

  it('ignores an abort after it settled', async () => {
    const clock = createTestClock()
    const c = new AbortController()
    const r = settle(withTimeout(Promise.resolve(1), 100, { signal: c.signal, clock }))
    await clock.advance(0)
    c.abort()
    await clock.advance(200)
    expect(r.state).toBe('fulfilled')
  })

  it('works with the default clock', async () => {
    await expect(withTimeout(never(), 1)).rejects.toBeInstanceOf(TimeoutError)
  })
})
