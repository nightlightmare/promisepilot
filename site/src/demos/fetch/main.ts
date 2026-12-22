// The fetch demo page: scenario tabs, the flaky server's controls, Send/Reset, the speed selector,
// the summary and the event log. The markup is written by site/demos.mjs; this script brings it
// to life.
import { createScaledClock } from '../shared/clock'
import { $, batchAnnouncements, seconds } from '../shared/live'
import { createFlakyServer, createRun, type DemoRun, presetSettings, SCENARIOS } from './model'
import type { ServerSettings } from './server'

const clock = createScaledClock(1)
const server = createFlakyServer({ clock, seed: 1 })
const status = $('#demo-status')
const logList = $('#demo-log')
const announce = batchAnnouncements(logList)

const tabs = SCENARIOS.map((s) => $<HTMLButtonElement>(`#tab-${s.id}`))
const panels = SCENARIOS.map((s) => $(`#panel-${s.id}`))
let current = 0
let run: DemoRun

// --- Server controls ----------------------------------------------------------------------------

const failureRate = $<HTMLInputElement>('#server-failure-rate')
const failure = $<HTMLSelectElement>('#server-failure')
const retryAfter = $<HTMLSelectElement>('#server-retry-after')
const slowShare = $<HTMLInputElement>('#server-slow-share')
const slowLatency = $<HTMLSelectElement>('#server-slow-latency')
const outage = $<HTMLInputElement>('#server-outage')

const percent = (input: HTMLInputElement) => {
  $(`#${input.id}-value`).textContent = `${input.value} %`
}

/** Shows `settings` in the controls. */
function showSettings(settings: ServerSettings) {
  failureRate.value = String(Math.round(settings.failureRate * 100))
  failure.value = String(settings.failure)
  retryAfter.value = settings.retryAfter === undefined ? '' : String(settings.retryAfter)
  slowShare.value = String(Math.round(settings.slowShare * 100))
  slowLatency.value = String(settings.slowLatency)
  outage.checked = settings.outage
  percent(failureRate)
  percent(slowShare)
}

/** Reads the controls into the server's settings, which every next request reads. */
function readSettings() {
  const s = server.settings
  s.failureRate = Number(failureRate.value) / 100
  s.failure = failure.value === 'network' ? 'network' : failure.value === '429' ? 429 : 503
  s.retryAfter = retryAfter.value ? Number(retryAfter.value) : undefined
  s.slowShare = Number(slowShare.value) / 100
  s.slowLatency = Number(slowLatency.value)
  s.outage = outage.checked
  percent(failureRate)
  percent(slowShare)
}

for (const control of [failureRate, failure, retryAfter, slowShare, slowLatency, outage])
  control.addEventListener(control instanceof HTMLSelectElement ? 'change' : 'input', readSettings)

// --- Rendering ----------------------------------------------------------------------------------

let frame = 0
/** Renders the log and the summary, at most once per animation frame. */
function scheduleRender() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    logList.replaceChildren(
      ...run.log.map((line) => {
        const li = document.createElement('li')
        li.className = line.kind
        const time = document.createElement('span')
        time.className = 'time'
        time.textContent = seconds(line.at)
        li.append(time, ` ${line.text}`)
        return li
      }),
    )
    const { succeeded, failed, attempts, requests } = run.summary
    $('#summary-succeeded').textContent = String(succeeded)
    $('#summary-failed').textContent = String(failed)
    $('#summary-attempts').textContent = String(attempts)
    $('#summary-requests').textContent = String(requests)
    $('#server-seen').textContent = String(server.seen)
    $('#server-seed').textContent = String(server.seed)
  })
  announce()
}

/** Starts over: cancels what is in flight, resets the server's counter and PRNG, clears the log. */
function reset(seed?: number) {
  clock.clearAll()
  server.reset(seed)
  run = createRun({ scenario: SCENARIOS[current]!, server, clock, onChange: scheduleRender })
  scheduleRender()
}

// --- Tabs (WAI-ARIA tabs pattern, automatic activation) -----------------------------------------

function select(index: number, focus = false) {
  current = index
  tabs.forEach((tab, i) => {
    tab.setAttribute('aria-selected', String(i === index))
    tab.tabIndex = i === index ? 0 : -1
    panels[i]!.hidden = i !== index
  })
  if (focus) tabs[index]!.focus()
  Object.assign(server.settings, presetSettings(SCENARIOS[index]!))
  showSettings(server.settings)
  reset()
  status.textContent = `${SCENARIOS[index]!.label}: server set up for this scenario.`
}

tabs.forEach((tab, i) => {
  tab.addEventListener('click', () => select(i))
  tab.addEventListener('keydown', (event) => {
    const last = tabs.length - 1
    const next = {
      ArrowRight: i === last ? 0 : i + 1,
      ArrowLeft: i === 0 ? last : i - 1,
      Home: 0,
      End: last,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    select(next, true)
  })
})

// --- Buttons ------------------------------------------------------------------------------------

/** Sends `count` requests on the current run and reports when they settled. */
function send(count: number) {
  const mine = run
  status.textContent = `Sending ${count === 1 ? '1 request' : `${count} requests`}…`
  void (count === 1 ? mine.send() : mine.sendMany(count)).then(() => {
    // A Reset or another tab started a new run meanwhile: its status is not ours to change.
    if (run !== mine || mine.summary.pending) return
    const { succeeded, failed } = mine.summary
    status.textContent = `Done: ${succeeded} succeeded, ${failed} failed.`
  })
}

$('#demo-send-1').addEventListener('click', () => send(1))
$('#demo-send-20').addEventListener('click', () => send(20))
$('#demo-reset').addEventListener('click', () => {
  reset()
  status.textContent = 'Reset.'
})
$('#server-new-seed').addEventListener('click', () => {
  reset(Math.floor(Math.random() * 2 ** 31))
  status.textContent = `New seed: ${server.seed}.`
})

const speed = $<HTMLSelectElement>('#demo-speed')
speed.addEventListener('change', () => clock.setSpeed(Number(speed.value)))

select(0)
status.textContent = ''
