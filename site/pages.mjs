// Writes the site's static pages. Each registered page has a path, a title, a description and a
// body builder returning Markdown (published next to the page as index.md, per llmstxt.org) and
// optionally its own HTML; the shared layout adds the head, header, nav and footer.
// vite.config.mjs calls writePages() before building; the output (site/.pages/) is not committed.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { sections } from '../scripts/llms.mjs'
import { stripBadges } from '../scripts/markdown.mjs'
import { articleList, articlePages, loadArticles } from './articles.mjs'
import {
  benchmarksDescription,
  benchmarksPage,
  benchmarksTitle,
  comparisonMeta,
  comparisonPage,
} from './comparison.mjs'
import { block, links, read, render, REPO, section } from './content.mjs'
import { demoPages } from './demos.mjs'
import { migrateDescription, migratePage, migrateTitle } from './migrate.mjs'

export const ORIGIN = 'https://nightlightmare.github.io'
export const BASE = '/promisepilot/'
const NPM = 'https://www.npmjs.com/package/promisepilot'

export const escape = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )

/** A page's absolute URL; `path` is below BASE, `''` for the home page, else ending in `/`. */
export const url = (path) => `${ORIGIN}${BASE}${path}`

/**
 * The Search Console verification token, only when it is a plain token, so a misconfigured
 * variable can never inject markup.
 *
 * @param {string | undefined} value `GOOGLE_SITE_VERIFICATION`
 */
export const verification = (value) => (/^[A-Za-z0-9_-]+$/.test(value ?? '') ? value : '')

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

/** The commit the site is built from: `GITHUB_SHA` in CI, else the checkout's HEAD. */
export function commit(env = process.env) {
  try {
    const sha = env.GITHUB_SHA || git('rev-parse', 'HEAD')
    return { sha, date: git('log', '-1', '--format=%cs', sha) }
  } catch {
    return { sha: env.GITHUB_SHA ?? '', date: '' }
  }
}

/**
 * The README's `### `promisepilot…`` sections (with their first sentence, as in llms.txt) and the
 * scoped packages (with their description), each with a GitHub URL.
 */
export function apiReference() {
  const subpaths = sections(read('README.md'))
    .filter((s) => s.level === 3 && /^`promisepilot[`/]/.test(s.text))
    .map((s) => ({ name: s.text.replaceAll('`', ''), url: `${REPO}#${s.anchor}`, note: s.summary }))
  const scoped = ['otel', 'redis', 'react', 'migrate'].map((dir) => {
    const { name, description } = JSON.parse(read(`packages/${dir}/package.json`))
    return { name, url: `${REPO}/tree/main/packages/${dir}#readme`, note: description }
  })
  return [...subpaths, ...scoped]
}

/** The README text above `## Why` without the title, badges and the status note. */
function intro() {
  const readme = stripBadges(read('README.md'))
  const lines = readme.slice(0, readme.indexOf('\n## ')).split('\n').slice(1)
  return lines
    .filter((line) => !line.startsWith('>'))
    .join('\n')
    .trim()
}

/**
 * @typedef {{ path: string, title: string, description: string, nav?: string, card?: string,
 *   script?: string, lastmod?: string, article?: ReturnType<typeof loadArticles>[number],
 *   body: (options: { sha: string, date: string, pages: Page[] }) =>
 *     { markdown: string, html?: string } }} Page
 */

/**
 * The page registry. `nav` puts a page into the header; pages that do not exist yet are not
 * listed (and so never linked). Articles (site/content/articles/) add `/articles/` and a page
 * each; without articles there is neither.
 *
 * @param {ReturnType<typeof loadArticles>} [articles] newest first
 * @returns {Page[]}
 */
export const registry = (articles = loadArticles()) => [
  {
    path: '',
    nav: 'Home',
    title: 'promisepilot: retry, rate limit, async debounce and timeouts around AbortSignal',
    description:
      'Retry with backoff, rate limiting, concurrency, async debounce and throttle, timeouts, circuit breaker, hedged requests, batching, caching and a wrapped fetch for TypeScript, built around AbortSignal. Zero dependencies.',
    body({ pages }) {
      const others = pages.filter((p) => p.path && p.card)
      const latest = pages.flatMap((p) => (p.article ? [p.article] : [])).slice(0, 3)
      const api = apiReference()
      const parts = [
        `# ${this.title}`,
        intro(),
        section('README.md', 'Why'),
        others.length
          ? `## On this site\n\n${others.map((p) => `- [${p.nav ?? p.title}](${BASE}${p.path}): ${p.card}`).join('\n')}`
          : '',
        latest.length
          ? `## Articles\n\n${articleList(latest, BASE)}\n\n[All articles](${BASE}articles/)`
          : '',
        '## API reference',
        'The reference is the README on GitHub and npm; the scoped packages have their own.',
        api.map((a) => `- [${a.name}](${a.url})${a.note ? `: ${a.note}` : ''}`).join('\n'),
      ].filter(Boolean)
      const raw = parts.join('\n\n')
      return { markdown: links(raw, 'README.md') }
    },
  },
  ...demoPages,
  {
    path: 'comparison/',
    nav: 'Comparison',
    ...comparisonMeta(),
    card: 'size, AbortSignal support, aborts while waiting, leaked listeners and composition against p-retry, p-limit, p-queue and the others, measured on every commit.',
    body: ({ sha, date }) => ({ markdown: comparisonPage({ sha, date }) }),
  },
  {
    path: 'benchmarks/',
    nav: 'Benchmarks',
    title: benchmarksTitle,
    description: benchmarksDescription,
    card: 'limiter throughput on 100 000 micro-tasks against p-limit, p-queue and bottleneck, with the method and every recorded run.',
    body: () => ({ markdown: benchmarksPage({ base: BASE }) }),
  },
  {
    path: 'migrate/',
    nav: 'Migrate',
    title: migrateTitle,
    description: migrateDescription,
    card: 'run the @promisepilot/migrate codemod, see before/after examples from its tests, and the manual steps for p-queue, p-map, p-timeout and delay.',
    body: () => migratePage(),
  },
  ...articlePages(articles, { base: BASE, render, escape }),
]

/** The site's pages, with the articles in site/content/articles/. */
export const pages = registry()

/** Header links: the registered pages in nav order, then the API reference and the repository. */
function nav(current, list) {
  const order = [
    'Home',
    'Debounce demo',
    'Fetch demo',
    'Comparison',
    'Benchmarks',
    'Migrate',
    'Articles',
  ]
  const local = order
    .map((label) => list.find((p) => p.nav === label))
    .filter(Boolean)
    .map((p) =>
      p.path === current
        ? `<a href="${BASE}${p.path}" aria-current="page">${escape(p.nav)}</a>`
        : `<a href="${BASE}${p.path}">${escape(p.nav)}</a>`,
    )
  return [...local, `<a href="${REPO}#api">API on GitHub</a>`, `<a href="${REPO}">GitHub</a>`]
    .map((a) => `<li>${a}</li>`)
    .join('')
}

function footer({ sha, date, version }) {
  const more = render(links(block('README.md', 'more-from'), 'README.md'))
  const built = sha
    ? `Built from commit <a href="${REPO}/commit/${escape(sha)}"><code>${escape(sha.slice(0, 7))}</code></a>${date ? ` on ${escape(date)}` : ''}.`
    : ''
  return `<footer>
      <h2>More from nightlightmare</h2>
      ${more}
      <p><a href="${REPO}">GitHub</a> · <a href="${NPM}">npm</a> · <a href="${REPO}/blob/main/LICENSE">MIT license</a> · <a href="${BASE}llms.txt">llms.txt</a></p>
      <p>${built} Latest release on npm: <a href="${NPM}">${escape(version)}</a>.</p>
      <p>No cookies, no analytics. The demos run in your browser and send nothing.</p>
    </footer>`
}

// Shiki colours code with inline styles, hence 'unsafe-inline' for styles only; no inline scripts.
export const CSP =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'self'; form-action 'none'; object-src 'none'"

/**
 * One HTML page.
 *
 * @param {{ path: string | null, title: string, description: string, html: string,
 *   script?: string }} page `path` null for 404.html, which has no canonical URL and no Markdown
 *   twin; `script` a module below `site/`, e.g. `src/demos/fetch/main.ts`
 * @param {{ sha: string, date: string, version: string, googleSiteVerification?: string,
 *   pages?: Page[] }} options `pages`: the registry for the nav, default `pages`
 */
export function layout(page, options) {
  const { path, title, description, html, script } = page
  const depth = path === null ? 0 : path.split('/').length - 1
  const up = '../'.repeat(depth + 1)
  const token = verification(options.googleSiteVerification)
  const canonical =
    path === null
      ? ''
      : `
    <link rel="canonical" href="${url(path)}" />
    <link rel="alternate" type="text/markdown" href="index.md" />
    <meta property="og:url" content="${url(path)}" />`
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="Content-Security-Policy" content="${CSP}" />
    <title>${escape(title)}</title>
    <meta name="description" content="${escape(description)}" />${canonical}
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="promisepilot" />
    <meta property="og:title" content="${escape(title)}" />
    <meta property="og:description" content="${escape(description)}" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${escape(title)}" />
    <meta name="twitter:description" content="${escape(description)}" />${
      token ? `\n    <meta name="google-site-verification" content="${token}" />` : ''
    }
    <link rel="stylesheet" href="${up}src/style.css" />${
      script ? `\n    <script type="module" src="${up}${script}"></script>` : ''
    }
  </head>
  <body>
    <a class="skip" href="#main">Skip to content</a>
    <header>
      <a class="brand" href="${BASE}">🧭 promisepilot</a>
      <nav aria-label="Site"><ul role="list">${nav(path, options.pages ?? pages)}</ul></nav>
    </header>
    <main id="main" tabindex="-1">
${html}
    </main>
    ${footer(options)}
  </body>
</html>
`
}

const notFound = {
  path: null,
  title: 'Page not found · promisepilot',
  description: 'This page does not exist on the promisepilot site.',
  html: `<h1>Page not found</h1>
<p>There is no page at this address. Go to the <a href="${BASE}">promisepilot home page</a> or the <a href="${REPO}#readme">README on GitHub</a>.</p>`,
}

/**
 * Writes every registered page and 404.html into `dir`, and returns Vite's inputs and each page's
 * Markdown (for the `index.md` files).
 *
 * @param {string} dir
 * @param {{ sha: string, date: string, version: string, googleSiteVerification?: string }} options
 * @param {Page[]} [list] the registry, default `pages`
 */
export function writePages(dir, options, list = pages) {
  rmSync(dir, { recursive: true, force: true })
  const input = {}
  const markdown = {}
  const opts = { ...options, pages: list }
  for (const page of list) {
    const body = page.body(opts)
    const html = body.html ?? render(body.markdown)
    mkdirSync(`${dir}/${page.path}`, { recursive: true })
    writeFileSync(`${dir}/${page.path}index.html`, layout({ ...page, html }, opts))
    input[page.path || 'index'] = `${dir}/${page.path}index.html`
    markdown[`${page.path}index.md`] = `${body.markdown.trim()}\n`
  }
  writeFileSync(`${dir}/404.html`, layout(notFound, opts))
  input['404'] = `${dir}/404.html`
  return { input, markdown }
}

/**
 * sitemap.xml listing every registered page; articles carry their date as `lastmod`.
 *
 * @param {Page[]} [list] the registry, default `pages`
 */
export const sitemap = (list = pages) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${list.map((p) => `  <url><loc>${url(p.path)}</loc>${p.lastmod ? `<lastmod>${p.lastmod}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`

export const robots = () => `User-agent: *
Allow: /

Sitemap: ${url('sitemap.xml')}
`
