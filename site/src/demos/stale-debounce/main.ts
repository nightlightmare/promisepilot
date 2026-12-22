// The stale-debounce demo page: two search boxes, a Replay, Reset and a speed selector. The
// markup is written by site/demos.mjs; this script brings it to life.
import { createScaledClock } from '../shared/clock'
import { $, batchAnnouncements, seconds } from '../shared/live'
import {
  createSide,
  type DemoSide,
  isStale,
  type Kind,
  replay,
  REPLAY_END,
  type SideState,
  type TimelineEvent,
} from './model'

const clock = createScaledClock(1)
const status = $('#demo-status')
const replayButton = $<HTMLButtonElement>('#demo-replay')
let started = 0

interface View {
  kind: () => Kind
  input: HTMLInputElement
  badge: HTMLElement
  caption: HTMLElement
  results: HTMLElement
  timeline: HTMLElement
  announce: () => void
  side?: DemoSide
}

const view = (name: string, kind: () => Kind): View => {
  const root = $(`[data-side="${name}"]`)
  const timeline = $('[data-timeline]', root)
  return {
    kind,
    input: $<HTMLInputElement>('input[type="search"]', root),
    badge: $('[data-badge]', root),
    caption: $('[data-caption]', root),
    results: $('[data-results]', root),
    timeline,
    announce: batchAnnouncements(timeline),
  }
}

const mode = () =>
  ($<HTMLInputElement>('input[name="demo-mode"]:checked').value === 'latest'
    ? 'latest'
    : 'debounceAsync') satisfies Kind
const views = [view('naive', () => 'naive'), view('fixed', mode)]

function show(v: View, state: SideState) {
  const { shown, input } = state
  v.badge.hidden = !isStale(state)
  v.badge.textContent = shown ? `Stale: results for "${shown.query}", input is "${input}"` : ''
  v.caption.textContent = shown ? `Results for "${shown.query}"` : 'No results yet'
  v.results.replaceChildren(
    ...(shown?.items.length ? shown.items : shown ? ['(no matches)'] : []).map((item) => {
      const li = document.createElement('li')
      li.textContent = item
      return li
    }),
  )
}

const describe = (e: TimelineEvent): string =>
  e.kind === 'rendered'
    ? `rendered results for "${e.query}"`
    : `request ${e.request} ${e.kind}: "${e.query}"`

function log(v: View, e: TimelineEvent) {
  const li = document.createElement('li')
  li.className = e.kind
  const time = document.createElement('span')
  time.className = 'time'
  time.textContent = seconds(e.at - started)
  li.append(time, ` ${describe(e)}`)
  v.timeline.append(li)
  v.announce()
}

/** Clears both sides and starts over with fresh debouncers and search APIs. */
function reset() {
  clock.clearAll()
  started = clock.now()
  for (const v of views) {
    v.input.value = ''
    v.timeline.replaceChildren()
    v.side = createSide(v.kind(), {
      clock,
      onEvent: (e) => log(v, e),
      onChange: (state) => show(v, state),
    })
    show(v, v.side.state)
  }
}

for (const v of views) v.input.addEventListener('input', () => v.side?.type(v.input.value))

replayButton.addEventListener('click', () => {
  reset()
  status.textContent = 'Replaying: typing "promise" into both boxes.'
  for (const v of views)
    replay(clock, (value) => {
      v.input.value = value
      v.side?.type(value)
    })
  clock.setTimeout(() => {
    status.textContent = 'Replay finished.'
  }, REPLAY_END)
})

$('#demo-reset').addEventListener('click', () => {
  reset()
  status.textContent = 'Reset.'
})

const speed = $<HTMLSelectElement>('#demo-speed')
speed.addEventListener('change', () => clock.setSpeed(Number(speed.value)))

for (const radio of document.querySelectorAll('input[name="demo-mode"]'))
  radio.addEventListener('change', () => {
    reset()
    status.textContent = `The right side now uses ${mode()}.`
  })

reset()
