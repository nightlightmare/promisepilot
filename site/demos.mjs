// The two demo pages (docs/design/promo.md C, D): their own HTML around the demo's markup, the
// code each demo runs (extracted from its modules' snippet regions, Q22) and README sections.
// The `markdown` of a page (its index.md) has the same text and code without the widgets.
import { anchor } from '../scripts/markdown.mjs'
import { links, read, render, section, snippet } from './content.mjs'

const code = (file) => `\`\`\`ts\n${snippet(file)}\n\`\`\``

/** README sections, links rewritten for the site. */
const readme = (...headings) =>
  links(headings.map((h) => section('README.md', h)).join('\n\n'), 'README.md')

const STALE = 'site/src/demos/stale-debounce'
const FETCH = 'site/src/demos/fetch'

/**
 * The tabs of the fetch demo, in order; `id` and `module` match `SCENARIOS` in
 * site/src/demos/fetch/model.ts (checked by a test), `label` is the tab and the heading in
 * site/content/fetch.md that explains it.
 */
export const fetchScenarios = [
  { id: 'retries', label: 'Retries', module: 'retries.ts' },
  { id: 'retry-after', label: 'Retry-After', module: 'retry-after.ts' },
  { id: 'hedging', label: 'Hedging', module: 'hedging.ts' },
  { id: 'breaker', label: 'Circuit breaker', module: 'breaker.ts' },
]

/** The modules whose snippet region each demo page shows, by page path. */
export const snippetModules = {
  'demos/stale-debounce/': [`${STALE}/naive.ts`, `${STALE}/fixed.ts`],
  'demos/fetch/': fetchScenarios.map((s) => `${FETCH}/${s.module}`),
}

/** The search box, results and timeline of one side of the stale-debounce demo. */
const side = (
  name,
  title,
  label,
  extra = '',
) => `<section class="side" data-side="${name}" aria-labelledby="${name}-title">
  <h2 id="${name}-title">${title}</h2>${extra}
  <label for="${name}-input">${label}</label>
  <input id="${name}-input" type="search" autocomplete="off" spellcheck="false" />
  <div class="output" aria-live="polite">
    <p class="badge" data-badge hidden></p>
    <p class="caption" data-caption>No results yet</p>
    <ul data-results></ul>
  </div>
  <h3 id="${name}-timeline-title">Timeline</h3>
  <ol class="timeline" data-timeline aria-live="polite" aria-labelledby="${name}-timeline-title"></ol>
</section>`

export const staleDebounce = {
  path: 'demos/stale-debounce/',
  nav: 'Debounce demo',
  card: 'two search boxes: a debounce that only delays calls shows stale results, debounceAsync does not',
  title: 'Debounced search showing stale results: an interactive demo',
  description:
    'Type into two search boxes and watch an older response overwrite a newer one, then the same search with debounceAsync.',
  script: 'src/demos/stale-debounce/main.ts',
  body() {
    const intro = read('site/content/stale-debounce.md').trim()
    const rest = [
      '## The code',
      'Each side runs exactly this code; the search API and the page around it are in [site/src/demos/stale-debounce](https://github.com/nightlightmare/promisepilot/tree/main/site/src/demos/stale-debounce). `clock` is the page’s clock: real time, slowed down by the speed selector.',
      '### A debounce that only delays calls',
      code(`${STALE}/naive.ts`),
      '### promisepilot',
      code(`${STALE}/fixed.ts`),
      readme('Async debounce that understands promises', 'Only the latest result'),
    ].join('\n\n')
    const markdown = [`# ${this.title}`, intro, rest].join('\n\n')
    const html = `<h1>${this.title}</h1>
${render(intro)}
<div class="demo stale-demo">
  <div class="toolbar">
    <button type="button" id="demo-replay">Replay</button>
    <button type="button" id="demo-reset">Reset</button>
    <label for="demo-speed">Speed</label>
    <select id="demo-speed">
      <option value="1" selected>1×</option>
      <option value="0.25">0.25×</option>
    </select>
    <p id="demo-status" role="status"></p>
  </div>
  <div class="sides">
${side('naive', 'A debounce that only delays calls', 'Search with the timer-only debounce')}
${side(
  'fixed',
  'promisepilot',
  'Search with promisepilot',
  `
  <fieldset class="mode">
    <legend>Mode</legend>
    <label><input type="radio" name="demo-mode" value="debounceAsync" checked /> <code>debounceAsync</code></label>
    <label><input type="radio" name="demo-mode" value="latest" /> <code>latest</code> behind the same timer</label>
  </fieldset>`,
)}
  </div>
</div>
${render(rest)}`
    return { markdown, html }
  },
}

/** The paragraph of README section `heading` that starts with `start`; fails when it is missing. */
export function paragraph(heading, start) {
  const found = section('README.md', heading)
    .split(/\n{2,}/)
    .find((p) => p.startsWith(start))
  if (!found) throw new Error(`README.md: no paragraph starting with "${start}" in "${heading}"`)
  return found
}

/** A labelled `<select>`; `options` are `[value, text]`, the first one selected unless `selected`. */
const select = (
  id,
  label,
  options,
  selected = options[0][0],
) => `<label for="${id}">${label}</label>
      <select id="${id}">${options
        .map(
          ([value, text]) =>
            `<option value="${value}"${value === selected ? ' selected' : ''}>${text}</option>`,
        )
        .join('')}</select>`

/** A labelled range input with its value shown next to it. */
const range = (id, label, max, step) => `<label for="${id}">${label}</label>
      <input id="${id}" type="range" min="0" max="${max}" step="${step}" value="0" />
      <output for="${id}" id="${id}-value">0 %</output>`

/** A scenario's explanation: its section of site/content/fetch.md without the heading. */
const explain = (s) =>
  section('site/content/fetch.md', s.label).split('\n').slice(1).join('\n').trim()

export const fetchDemo = {
  path: 'demos/fetch/',
  nav: 'Fetch demo',
  card: 'createFetch against an in-browser flaky server: retries, Retry-After, hedging and a circuit breaker',
  title: 'A resilient fetch against a flaky server: retries, Retry-After, hedging, circuit breaker',
  description:
    'createFetch from promisepilot against a flaky server that runs in the page: retries with backoff, Retry-After, hedged requests and a circuit breaker, with every event in a log.',
  script: 'src/demos/fetch/main.ts',
  body() {
    const content = read('site/content/fetch.md')
    const intro = content.slice(0, content.indexOf('\n## ')).trim()
    const api = ['promisepilot/fetch', 'promisepilot/hedge', 'promisepilot/breaker']
      .map((name) => `[\`${name}\`](#${anchor(`\`${name}\``)})`)
      .join(', ')
    const rest = [
      '## What createFetch retries',
      'From the README’s [Wrapped fetch](#wrapped-fetch) section:',
      paragraph('Wrapped fetch', '**What is retried.**'),
      `The full reference is in the README: ${api}. Hedging and the breaker are composed around \`createFetch\`, which has no option for either. The server and the page around the scenarios are in [site/src/demos/fetch](https://github.com/nightlightmare/promisepilot/tree/main/site/src/demos/fetch).`,
    ].join('\n\n')
    const restMarkdown = links(rest, 'README.md')
    const scenarioMarkdown = fetchScenarios
      .map((s) => [`## ${s.label}`, explain(s), code(`${FETCH}/${s.module}`)].join('\n\n'))
      .join('\n\n')
    const markdown = [`# ${this.title}`, intro, scenarioMarkdown, restMarkdown].join('\n\n')
    const tabs = fetchScenarios
      .map(
        (s, i) =>
          `<button type="button" role="tab" id="tab-${s.id}" aria-controls="panel-${s.id}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}">${s.label}</button>`,
      )
      .join('\n    ')
    const panels = fetchScenarios
      .map(
        (
          s,
          i,
        ) => `<section role="tabpanel" id="panel-${s.id}" aria-labelledby="tab-${s.id}" tabindex="0"${i === 0 ? '' : ' hidden'}>
    <h2>${s.label}</h2>
${render(explain(s))}
${render(code(`${FETCH}/${s.module}`))}
  </section>`,
      )
      .join('\n  ')
    const html = `<h1>${this.title}</h1>
${render(intro)}
<div class="demo fetch-demo">
  <div role="tablist" aria-label="Scenarios">
    ${tabs}
  </div>
  ${panels}
  <fieldset class="server">
    <legend>Flaky server</legend>
    <div class="controls">
      ${range('server-failure-rate', 'Failure rate', 90, 10)}
      ${select('server-failure', 'Fails with', [
        ['503', '503 Service Unavailable'],
        ['429', '429 Too Many Requests'],
        ['network', 'a network error (TypeError)'],
      ])}
      ${select('server-retry-after', 'Retry-After', [
        ['', 'none'],
        ['1', '1 s'],
        ['2', '2 s'],
        ['5', '5 s'],
      ])}
      ${range('server-slow-share', 'Slow tail', 50, 5)}
      ${select(
        'server-slow-latency',
        'Slow latency',
        [
          ['500', '500 ms'],
          ['1000', '1 s'],
          ['3000', '3 s'],
        ],
        '1000',
      )}
      <label class="check"><input id="server-outage" type="checkbox" /> Outage: every request fails</label>
    </div>
    <p>Seed <span id="server-seed">1</span> <button type="button" id="server-new-seed">New seed</button> · Requests the server saw: <span id="server-seen">0</span></p>
  </fieldset>
  <div class="toolbar">
    <button type="button" id="demo-send-1">Send 1 request</button>
    <button type="button" id="demo-send-20">Send 20 requests</button>
    <button type="button" id="demo-reset">Reset</button>
    ${select('demo-speed', 'Speed', [
      ['1', '1×'],
      ['0.25', '0.25×'],
    ])}
    <p id="demo-status" role="status"></p>
  </div>
  <h2 id="summary-title">Summary</h2>
  <dl class="summary" aria-labelledby="summary-title">
    <div><dt>Succeeded</dt><dd id="summary-succeeded">0</dd></div>
    <div><dt>Failed</dt><dd id="summary-failed">0</dd></div>
    <div><dt>Attempts</dt><dd id="summary-attempts">0</dd></div>
    <div><dt>Requests the server saw</dt><dd id="summary-requests">0</dd></div>
  </dl>
  <h2 id="log-title">Event log</h2>
  <p class="hint">Newest first, at most 200 lines. "#n" is the operation; times are since Reset.</p>
  <ol class="log" id="demo-log" aria-live="polite" aria-labelledby="log-title" tabindex="0"></ol>
</div>
${render(restMarkdown)}`
    return { markdown, html }
  },
}

export const demoPages = [staleDebounce, fetchDemo]
