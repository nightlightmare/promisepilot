import { act, renderHook } from '@testing-library/react'
import { AbortError } from 'promisepilot'
import { StrictMode } from 'react'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { useLatestAsync, type UseLatestAsyncResult } from '../src'
import { deferred, failOnUnhandledRejections, type Deferred } from './helpers'

failOnUnhandledRejections()

/** `fn(id, signal)` returning a new deferred per call, kept in `calls`. */
function setup() {
  const calls: { id: string; signal: AbortSignal; d: Deferred<string> }[] = []
  const fn = vi.fn<(id: string, signal: AbortSignal) => Promise<string>>((id, signal) => {
    const d = deferred<string>()
    calls.push({ id, signal, d })
    return d.promise
  })
  return { calls, fn }
}

describe('useLatestAsync', () => {
  it('starts idle and runs nothing during render', () => {
    const { fn } = setup()
    const { result } = renderHook(() => useLatestAsync(fn))
    expect(result.current.status).toBe('idle')
    expect(result.current.data).toBeUndefined()
    expect(result.current.error).toBeUndefined()
    expect(fn).not.toHaveBeenCalled()
  })

  it('sets pending at once and the data on success', async () => {
    const { calls, fn } = setup()
    const { result } = renderHook(() => useLatestAsync(fn))
    act(() => result.current.run('a'))
    expect(result.current.status).toBe('pending')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(calls[0]!.id).toBe('a')
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal)
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current).toMatchObject({ status: 'success', data: 'A', error: undefined })
  })

  it('supersedes: the older signal aborts and its result is never rendered', async () => {
    const { calls, fn } = setup()
    const renders: (string | undefined)[] = []
    const { result } = renderHook(() => {
      const r = useLatestAsync(fn)
      renders.push(r.data)
      return r
    })
    act(() => result.current.run('a'))
    act(() => result.current.run('b'))
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(calls[0]!.signal.reason).toBeInstanceOf(AbortError)
    expect(calls[1]!.signal.aborted).toBe(false)
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current.status).toBe('pending')
    await act(async () => calls[1]!.d.resolve('B'))
    expect(result.current.data).toBe('B')
    expect(renders).not.toContain('A')
  })

  it('ignores a superseded failure', async () => {
    const { calls, fn } = setup()
    const { result } = renderHook(() => useLatestAsync(fn))
    act(() => result.current.run('a'))
    act(() => result.current.run('b'))
    await act(async () => calls[0]!.d.reject(new Error('stale')))
    expect(result.current.status).toBe('pending')
    expect(result.current.error).toBeUndefined()
  })

  it('keeps the last data on failure and clears the error on success', async () => {
    const { calls, fn } = setup()
    const { result } = renderHook(() => useLatestAsync(fn))
    act(() => result.current.run('a'))
    await act(async () => calls[0]!.d.resolve('A'))
    const error = new Error('boom')
    act(() => result.current.run('b'))
    expect(result.current).toMatchObject({ status: 'pending', data: 'A' })
    await act(async () => calls[1]!.d.reject(error))
    expect(result.current).toMatchObject({ status: 'error', data: 'A', error })
    act(() => result.current.run('c'))
    expect(result.current).toMatchObject({ status: 'pending', data: 'A', error })
    await act(async () => calls[2]!.d.resolve('C'))
    expect(result.current).toMatchObject({ status: 'success', data: 'C', error: undefined })
  })

  it('stores non-Error rejections', async () => {
    const { calls, fn } = setup()
    const { result } = renderHook(() => useLatestAsync(fn))
    act(() => result.current.run('a'))
    await act(async () => calls[0]!.d.reject(null))
    expect(result.current).toMatchObject({ status: 'error', error: null })
  })

  it('never stores an AbortError and returns to the last settled status', async () => {
    const { calls, fn } = setup()
    const { result } = renderHook(() => useLatestAsync(fn))
    act(() => result.current.run('a'))
    await act(async () => calls[0]!.d.reject(new DOMException('gone', 'AbortError')))
    expect(result.current).toMatchObject({ status: 'idle', error: undefined })
    act(() => result.current.run('b'))
    await act(async () => calls[1]!.d.resolve('B'))
    act(() => result.current.run('c'))
    await act(async () => calls[2]!.d.reject(new AbortError()))
    expect(result.current).toMatchObject({ status: 'success', data: 'B', error: undefined })
  })

  it('cancel aborts the running invocation and returns to the last settled status', async () => {
    const { calls, fn } = setup()
    const { result } = renderHook(() => useLatestAsync(fn))
    act(() => result.current.cancel()) // nothing to cancel
    expect(result.current.status).toBe('idle')
    act(() => result.current.run('a'))
    act(() => result.current.cancel())
    expect(calls[0]!.signal.aborted).toBe(true)
    expect(result.current.status).toBe('idle')
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current).toMatchObject({ status: 'idle', data: undefined })

    act(() => result.current.run('b'))
    await act(async () => calls[1]!.d.reject(new Error('x')))
    act(() => result.current.run('c'))
    act(() => result.current.cancel())
    expect(result.current.status).toBe('error')
    // `run` still works after `cancel`.
    act(() => result.current.run('d'))
    await act(async () => calls[3]!.d.resolve('D'))
    expect(result.current).toMatchObject({ status: 'success', data: 'D' })
  })

  it('reads fn from the latest render', async () => {
    const first = vi.fn<() => Promise<string>>(async () => 'first')
    const second = vi.fn<() => Promise<string>>(async () => 'second')
    const { result, rerender } = renderHook(({ fn }) => useLatestAsync(fn), {
      initialProps: { fn: first },
    })
    const { run } = result.current
    rerender({ fn: second })
    await act(async () => run())
    expect(first).not.toHaveBeenCalled()
    expect(result.current.data).toBe('second')
  })

  it('keeps run and cancel stable across renders', async () => {
    const { calls, fn } = setup()
    const { result, rerender } = renderHook(() => useLatestAsync(fn))
    const { run, cancel } = result.current
    act(() => run('a'))
    await act(async () => calls[0]!.d.resolve('A'))
    rerender()
    expect(result.current.run).toBe(run)
    expect(result.current.cancel).toBe(cancel)
    expect('flush' in result.current).toBe(false)
  })

  it('unmount aborts the running invocation; its result is dropped', async () => {
    const { calls, fn } = setup()
    const { result, unmount } = renderHook(() => useLatestAsync(fn))
    act(() => result.current.run('a'))
    unmount()
    expect(calls[0]!.signal.aborted).toBe(true)
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current.status).toBe('pending')
  })

  it('works after the StrictMode double mount', async () => {
    const { calls, fn } = setup()
    const { result, unmount } = renderHook(() => useLatestAsync(fn), { wrapper: StrictMode })
    act(() => result.current.run('a'))
    expect(fn).toHaveBeenCalledTimes(1)
    await act(async () => calls[0]!.d.resolve('A'))
    expect(result.current.data).toBe('A')
    act(() => result.current.run('b'))
    unmount()
    expect(calls[1]!.signal.aborted).toBe(true)
  })

  it('types run from fn (ADR 12 overloads)', () => {
    const { result } = renderHook(() => {
      const withSignal = useLatestAsync((id: number, _signal: AbortSignal) =>
        Promise.resolve(String(id)),
      )
      const noSignal = useLatestAsync(async (id: number, full: boolean) => (full ? id : 0))
      const noArgs = useLatestAsync(async () => true)
      return { withSignal, noSignal, noArgs }
    })
    const { withSignal, noSignal, noArgs } = result.current
    expectTypeOf(withSignal).toEqualTypeOf<UseLatestAsyncResult<[id: number], string>>()
    expectTypeOf(withSignal.run).parameters.toEqualTypeOf<[id: number]>()
    expectTypeOf(withSignal.run).returns.toEqualTypeOf<void>()
    expectTypeOf(withSignal.data).toEqualTypeOf<string | undefined>()
    expectTypeOf(withSignal.status).toEqualTypeOf<'idle' | 'pending' | 'success' | 'error'>()
    expectTypeOf(noSignal.run).parameters.toEqualTypeOf<[id: number, full: boolean]>()
    expectTypeOf(noSignal.data).toEqualTypeOf<number | undefined>()
    expectTypeOf(noArgs.run).parameters.toEqualTypeOf<[]>()
    expectTypeOf(noArgs.data).toEqualTypeOf<boolean | undefined>()
    const neverCalled = () => {
      // @ts-expect-error -- an optional parameter would receive the signal
      useLatestAsync(async (_id: number, _page?: number) => 1)
      // @ts-expect-error -- wrong argument type
      withSignal.run('x')
    }
    expectTypeOf(neverCalled).toBeFunction()
  })
})
