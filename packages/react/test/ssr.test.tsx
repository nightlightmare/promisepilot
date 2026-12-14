// @vitest-environment node
import { createManualClock } from 'promisepilot/testing'
import { renderToString } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { useDebouncedAsync, useLatestAsync } from '../src'

it('renders idle state on the server and starts nothing', () => {
  const clock = createManualClock()
  const fn = vi.fn<(q: string) => Promise<string>>(async (q) => q)
  function Search() {
    const debounced = useDebouncedAsync(fn, 300, { clock, leading: true })
    const last = useLatestAsync(fn)
    return (
      <p>
        {debounced.status}/{last.status}/{String(debounced.data ?? last.data ?? 'none')}
      </p>
    )
  }
  expect(renderToString(<Search />)).toBe('<p>idle<!-- -->/<!-- -->idle<!-- -->/<!-- -->none</p>')
  expect(fn).not.toHaveBeenCalled()
  expect(clock.timers).toBe(0)
})
