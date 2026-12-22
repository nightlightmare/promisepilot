// The two demo pages (docs/design/promo.md C, D): their own HTML around the demo's markup, the
// code each demo runs (extracted from its modules' snippet regions, Q22) and README sections.
// The `markdown` of a page (its index.md) has the same text and code without the widgets.
import { links, read, render, section, snippet } from './content.mjs'

const code = (file) => `\`\`\`ts\n${snippet(file)}\n\`\`\``

/** README sections, links rewritten for the site. */
const readme = (...headings) =>
  links(headings.map((h) => section('README.md', h)).join('\n\n'), 'README.md')

const STALE = 'site/src/demos/stale-debounce'

/** The modules whose snippet region each demo page shows, by page path. */
export const snippetModules = {
  'demos/stale-debounce/': [`${STALE}/naive.ts`, `${STALE}/fixed.ts`],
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

export const demoPages = [staleDebounce]
