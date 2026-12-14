import { act, renderHook } from '@testing-library/react'
import { AbortError } from 'promisepilot'
import { createManualClock, type ManualClock } from 'promisepilot/testing'
import { StrictMode } from 'react'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import {
  useDebouncedAsync,
  type UseDebouncedAsyncOptions,
  type UseDebouncedAsyncResult,
} from '../src'
import { deferred, failOnUnhandledRejections, type Deferred } from './helpers'

failOnUnhandledRejections()

/** `fn(q, signal)` returning a new deferred per call, kept in `calls`. */
function setup() {
  const calls: { q: string; signal: AbortSignal; d: Deferred<string> }[] = []
  const fn = vi.fn<(q: string, signal: AbortSignal) => Promise<string>>((q, signal) => {
    const d = deferred<string>()
    calls.push({ q, signal, d })
    return d.promise
  })
  return { calls, fn }
}

const advance = (clock: ManualClock, ms: number) => act(() => clock.advance(ms))

function renderDebounced(wait = 300, opts: Omit<UseDebouncedAsyncOptions, 'clock'> = {}) {
  const clock = createManualClock()
  const { calls, fn } = setup()
  const hook = renderHook((props) => useDebouncedAsync(fn, props.wait, { ...props.opts, clock }), {
    initialProps: { wait, opts },
  })
  return { ...hook, calls, clock, fn }
}

describe('useDebouncedAsync', () => {
  it('starts idle and schedules nothing during render', () => {
    const { result, clock, fn } = renderDebounced()
    expect(result.current).toMatchObject({ status: 'idle', data: undefined, error: undefined })
    expect(clock.timers).toBe(0)
    expect(fn).not.toHaveBeenCalled()
  })

  it('collapses a burst into one trailing call; pending while debouncing', async () => {
    const { result, calls, clock, fn } = renderDebounced()
    act(() => result.current.run('a'))
    expect(result.current.status).toBe('pending')
    await advance(clock, 200)
    act(() => result.current.run('ab'))
    await advance(clock, 200)
    act(() => result.current.run('abc'))
    await advance(clock, 299)
    expect(fn).not.toHaveBeenCalled()
    expect(result.current.status).toBe('pending')
    await advance(clock, 1)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(calls[0]!.q).toBe('abc')
    await act(async () => calls[0]!.d.resolve('ABC'))
    expect(result.current).toMatchObject({ status: 'success', data: 'ABC' })
  })

  it('leading invokes on the first call of a burst', async () => {
    const { result, calls, clock, fn } = renderDebounced(300, { leading: true, trailing: false })
    act(() => result.current.run('a'))
    expect(fn).toHaveBeenCalledTimes(1)
    act(() => result.current.run('b'))
    await advance(clock, 300)
    expect(fn).toHaveBeenCalledTimes(1)
    // The dropped call shares the leading invocation's result.
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current).toMatchObject({ status: 'success', data: 'A' })
  })

  it('leading and trailing invoke at both ends of a burst', async () => {
    const { result, calls, clock } = renderDebounced(300, { leading: true })
    act(() => result.current.run('a'))
    act(() => result.current.run('b'))
    await advance(clock, 300)
    expect(calls.map((c) => c.q)).toEqual(['a', 'b'])
    expect(calls[0]!.signal.aborted).toBe(true)
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current.status).toBe('pending')
    await act(async () => calls[1]!.d.resolve('B'))
    expect(result.current.data).toBe('B')
  })

  it('a burst dropped with nothing to share returns to the last settled status', async () => {
    const { result, clock, fn } = renderDebounced(300, { trailing: false })
    act(() => result.current.run('a'))
    await advance(clock, 300)
    expect(fn).not.toHaveBeenCalled()
    expect(result.current.status).toBe('idle')
  })

  it('maxWait invokes while calls keep coming', async () => {
    const { result, calls, clock } = renderDebounced(300, { maxWait: 500 })
    act(() => result.current.run('a'))
    for (const q of ['b', 'c', 'd', 'e']) {
      // oxlint-disable-next-line no-await-in-loop -- one step of time per call
      await advance(clock, 150)
      act(() => result.current.run(q))
    }
    // 600 ms of calls 150 ms apart: maxWait fired at 500 with the call at 450.
    expect(calls.map((c) => c.q)).toEqual(['d'])
    await act(async () => calls[0]!.d.resolve('D'))
    expect(result.current.status).toBe('pending') // 'e' still waits
    await advance(clock, 300)
    await act(async () => calls[1]!.d.resolve('E'))
    expect(result.current).toMatchObject({ status: 'success', data: 'E' })
  })

  it('flush invokes the waiting call now', async () => {
    const { result, calls, clock, fn } = renderDebounced()
    act(() => result.current.flush()) // before any run: nothing to flush
    act(() => result.current.run('a'))
    act(() => result.current.flush())
    expect(fn).toHaveBeenCalledTimes(1)
    expect(clock.timers).toBe(0)
    act(() => result.current.flush()) // flushing the running invocation changes nothing
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current).toMatchObject({ status: 'success', data: 'A' })
    act(() => result.current.flush()) // idle
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('a flushed failure is stored and not left unhandled', async () => {
    const { result, calls } = renderDebounced()
    act(() => result.current.run('a'))
    act(() => result.current.flush())
    const error = new Error('boom')
    await act(async () => calls[0]!.d.reject(error))
    expect(result.current).toMatchObject({ status: 'error', error })
  })

  it('a newer invocation aborts the running one; its result is never rendered', async () => {
    const { calls, clock, fn } = renderDebounced()
    const renders: (string | undefined)[] = []
    const { result } = renderHook(() => {
      const r = useDebouncedAsync(fn, 300, { clock })
      renders.push(r.data)
      return r
    })
    act(() => result.current.run('a'))
    await advance(clock, 300)
    act(() => result.current.run('b'))
    await advance(clock, 300)
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(calls[0]!.signal.reason).toBeInstanceOf(AbortError)
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current.status).toBe('pending')
    await act(async () => calls[1]!.d.resolve('B'))
    expect(result.current.data).toBe('B')
    expect(renders).not.toContain('A')
  })

  it('a run during an invocation keeps it running until the next one starts', async () => {
    const { result, calls, clock } = renderDebounced()
    act(() => result.current.run('a'))
    await advance(clock, 300)
    act(() => result.current.run('b'))
    // 'a' finishes while 'b' waits: its result belongs to a superseded run and is dropped.
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current).toMatchObject({ status: 'pending', data: undefined })
    await advance(clock, 300)
    await act(async () => calls[1]!.d.resolve('B'))
    expect(result.current).toMatchObject({ status: 'success', data: 'B' })
  })

  it('keeps the last data on failure', async () => {
    const { result, calls, clock } = renderDebounced()
    act(() => result.current.run('a'))
    await advance(clock, 300)
    await act(async () => calls[0]!.d.resolve('A'))
    const error = new Error('boom')
    act(() => result.current.run('b'))
    await advance(clock, 300)
    await act(async () => calls[1]!.d.reject(error))
    expect(result.current).toMatchObject({ status: 'error', data: 'A', error })
    act(() => result.current.run('c'))
    await advance(clock, 300)
    await act(async () => calls[2]!.d.resolve('C'))
    expect(result.current).toMatchObject({ status: 'success', data: 'C', error: undefined })
  })

  it('never stores an AbortError thrown by fn', async () => {
    const { result, calls, clock } = renderDebounced()
    act(() => result.current.run('a'))
    await advance(clock, 300)
    await act(async () => calls[0]!.d.reject(new AbortError()))
    expect(result.current).toMatchObject({ status: 'idle', error: undefined })
  })

  it('cancel drops the waiting call and returns to the last settled status', async () => {
    const { result, calls, clock, fn } = renderDebounced()
    act(() => result.current.run('a'))
    act(() => result.current.cancel())
    expect(result.current.status).toBe('idle')
    expect(clock.timers).toBe(0)
    await advance(clock, 300)
    expect(fn).not.toHaveBeenCalled()

    act(() => result.current.run('b'))
    await advance(clock, 300)
    await act(async () => calls[0]!.d.resolve('B'))
    act(() => result.current.run('c'))
    await advance(clock, 300)
    act(() => result.current.cancel())
    expect(calls[1]!.signal.aborted).toBe(true)
    expect(result.current).toMatchObject({ status: 'success', data: 'B' })
    await act(async () => calls[1]!.d.resolve('C'))
    expect(result.current.data).toBe('B')
  })

  it('a new fn every render does not reset the debounce; the latest fn runs', async () => {
    const clock = createManualClock()
    const { result, rerender } = renderHook(
      ({ label }) => useDebouncedAsync(async (q: string) => `${label}:${q}`, 300, { clock }),
      { initialProps: { label: 'first' } },
    )
    act(() => result.current.run('a'))
    await advance(clock, 200)
    rerender({ label: 'second' })
    await advance(clock, 100)
    expect(result.current).toMatchObject({ status: 'success', data: 'second:a' })
  })

  it('changing wait cancels and recreates the inner function', async () => {
    const { result, calls, clock, fn, rerender } = renderDebounced(300)
    act(() => result.current.run('a'))
    await advance(clock, 300)
    act(() => result.current.run('b'))
    rerender({ wait: 100, opts: {} })
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(clock.timers).toBe(0)
    expect(result.current.status).toBe('idle')
    act(() => result.current.run('c'))
    await advance(clock, 100)
    expect(fn).toHaveBeenCalledTimes(2)
    expect(calls[1]!.q).toBe('c')
    await act(async () => calls[1]!.d.resolve('C'))
    expect(result.current.data).toBe('C')
  })

  it('changing an option cancels; equal options do not', async () => {
    const { result, calls, clock, rerender } = renderDebounced(300)
    act(() => result.current.run('a'))
    await advance(clock, 300)
    rerender({ wait: 300, opts: {} }) // a new but equal options object
    expect(calls[0]!.signal.aborted).toBe(false)
    rerender({ wait: 300, opts: { leading: true } })
    expect(calls[0]!.signal.aborted).toBe(true)
    act(() => result.current.run('b'))
    expect(calls[1]!.q).toBe('b') // leading now
  })

  it('keeps run, cancel and flush stable across renders and option changes', () => {
    const { result, rerender } = renderDebounced(300)
    const { run, cancel, flush } = result.current
    rerender({ wait: 500, opts: { maxWait: 1000 } })
    expect(result.current.run).toBe(run)
    expect(result.current.cancel).toBe(cancel)
    expect(result.current.flush).toBe(flush)
  })

  it('unmount aborts the running invocation and clears the timers', async () => {
    const { result, calls, clock, unmount } = renderDebounced(300)
    act(() => result.current.run('a'))
    await advance(clock, 300)
    act(() => result.current.run('b'))
    expect(clock.timers).toBe(1)
    unmount()
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(clock.timers).toBe(0)
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current.data).toBeUndefined()
  })

  it('works after the StrictMode double mount', async () => {
    const clock = createManualClock()
    const { calls, fn } = setup()
    const { result, unmount } = renderHook(() => useDebouncedAsync(fn, 300, { clock }), {
      wrapper: StrictMode,
    })
    act(() => result.current.run('a'))
    await advance(clock, 300)
    expect(fn).toHaveBeenCalledTimes(1)
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current.data).toBe('A')
    act(() => result.current.run('b'))
    await advance(clock, 300)
    unmount()
    expect(calls[1]!.signal.aborted).toBe(true)
  })

  it('throws from run on an invalid wait', () => {
    const { result } = renderHook(() => useDebouncedAsync(async () => 1, -1))
    expect(() => result.current.run()).toThrow(RangeError)
  })

  it('types run from fn (ADR 12 overloads)', () => {
    const { result } = renderHook(() => {
      const withSignal = useDebouncedAsync(
        (q: string, _signal: AbortSignal) => Promise.resolve(q.length),
        300,
      )
      const noSignal = useDebouncedAsync(async (q: string, page: number) => [q, page] as const, 300)
      const noArgs = useDebouncedAsync(async () => 'x', 300, { leading: true })
      return { withSignal, noSignal, noArgs }
    })
    const { withSignal, noSignal, noArgs } = result.current
    expectTypeOf(withSignal).toEqualTypeOf<UseDebouncedAsyncResult<[q: string], number>>()
    expectTypeOf(withSignal.run).parameters.toEqualTypeOf<[q: string]>()
    expectTypeOf(withSignal.run).returns.toEqualTypeOf<void>()
    expectTypeOf(withSignal.flush).toEqualTypeOf<() => void>()
    expectTypeOf(withSignal.cancel).toEqualTypeOf<() => void>()
    expectTypeOf(noSignal.run).parameters.toEqualTypeOf<[q: string, page: number]>()
    expectTypeOf(noSignal.data).toEqualTypeOf<readonly [string, number] | undefined>()
    expectTypeOf(noArgs.run).parameters.toEqualTypeOf<[]>()
    expectTypeOf(noArgs.data).toEqualTypeOf<string | undefined>()
    expectTypeOf(noArgs.error).toBeUnknown()
    const neverCalled = () => {
      // @ts-expect-error -- a rest parameter would receive the signal
      useDebouncedAsync(async (..._qs: string[]) => 1, 300)
      // @ts-expect-error -- wrong argument type
      noSignal.run('q', 'page')
    }
    expectTypeOf(neverCalled).toBeFunction()
  })
})
