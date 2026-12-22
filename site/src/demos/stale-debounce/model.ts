// The demo without the DOM: a side's state (its input and the results it shows), and the replay.
// main.ts renders it; test/stale-debounce.test.ts drives it with a manual clock.
import type { Clock } from 'promisepilot'
import { createSearchApi, type Results, type SearchEvent } from './api'
import { debouncedSearch, latestSearch } from './fixed'
import { naiveSearch } from './naive'

export type Kind = 'naive' | 'debounceAsync' | 'latest'

export type TimelineEvent = SearchEvent | { kind: 'rendered'; query: string; at: number }

export interface SideState {
  /** The input's current value. */
  input: string
  /** The results on screen, if any. */
  shown: Results | undefined
}

/** A side shows a stale result when the results on screen are for another query than the input. */
export const isStale = (state: SideState): boolean =>
  state.shown !== undefined && state.shown.query !== state.input

export interface DemoSide {
  readonly state: SideState
  /** The user typed: the input is now `value`. */
  type(value: string): void
}

/**
 * One side of the demo over its own search API (same seed on both sides, so the same latencies).
 * `onEvent` gets every request event and every render; `onChange` runs after each state change.
 */
export function createSide(
  kind: Kind,
  opts: {
    clock: Clock
    seed?: number
    onEvent?: (event: TimelineEvent) => void
    onChange?: (state: SideState) => void
  },
): DemoSide {
  const { clock, onEvent, onChange } = opts
  const state: SideState = { input: '', shown: undefined }
  const search = createSearchApi({ clock, seed: opts.seed ?? 1, ...(onEvent && { onEvent }) })
  const render = (results: Results) => {
    state.shown = results
    onEvent?.({ kind: 'rendered', query: results.query, at: clock.now() })
    onChange?.(state)
  }
  const make = { naive: naiveSearch, debounceAsync: debouncedSearch, latest: latestSearch }[kind]
  const call = make({ search, render, clock })
  return {
    state,
    type(value) {
      state.input = value
      onChange?.(state)
      void call(value)
    },
  }
}

/** The word the replay types. */
export const WORD = 'promise'

/**
 * The replay's keystrokes, in ms from its start: "pro" quickly, a pause just longer than the
 * 300 ms debounce (so a request for "pro" goes out), then "mise" quickly.
 */
export const REPLAY: readonly { at: number; value: string }[] = [
  0, 80, 160, 520, 600, 680, 760,
].map((at, i) => ({ at, value: WORD.slice(0, i + 1) }))

/**
 * When every request of the replay has settled: the last keystroke, the debounce, and an answer
 * slower than any query can take (at most 2000 + 100 ms, see `latency`).
 */
export const REPLAY_END = (REPLAY.at(-1)?.at ?? 0) + 300 + 2100

/** Types the replay into `type` on `clock`. */
export function replay(clock: Clock, type: (value: string) => void): void {
  for (const { at, value } of REPLAY) clock.setTimeout(() => type(value), at)
}
