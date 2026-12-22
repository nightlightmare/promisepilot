// Writes llms.txt (a short index for AI coding assistants, https://llmstxt.org) and
// llms-full.txt (the root README plus the scoped packages' READMEs in one file) at the repository
// root, from the READMEs, so they never drift from them. They are not in any package's `files`:
// the core's tarball already carries the README (ADR 46).
//
//   node scripts/llms.mjs           write both files
//   node scripts/llms.mjs --check   fail if either is stale (CI's `check` job)
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { external, headings, mapLinks, repoPath, stripBadges } from './markdown.mjs'

export const repo = 'https://github.com/nightlightmare/promisepilot'

/** The docs site (site/, deployed to GitHub Pages). */
export const site = 'https://nightlightmare.github.io/promisepilot/'

/**
 * Site pages for `## Optional`, by path below `site`. Only pages that are deployed belong here:
 * site/test/links.test.mjs fails on a URL in llms.txt or the README that the site does not build.
 */
export const sitePages = [
  {
    path: '',
    title: 'Docs site',
    note: "overview, the README's introduction and links to the API reference",
  },
  {
    path: 'comparison/',
    title: 'Comparison',
    note: 'size, AbortSignal support, aborts while waiting, leaked listeners and composition against p-retry, p-limit, p-queue and the others, measured on every commit',
  },
  {
    path: 'benchmarks/',
    title: 'Benchmarks',
    note: 'limiter throughput on 100 000 micro-tasks against p-limit, p-queue and bottleneck, with the method and every recorded run',
  },
  {
    path: 'migrate/',
    title: 'Migrating from p-retry, p-limit, p-throttle and p-debounce',
    note: 'the @promisepilot/migrate codemod with before/after examples from its tests, and the manual steps',
  },
  {
    path: 'demos/stale-debounce/',
    title: 'Stale debounce demo',
    note: 'a timer-only debounce vs debounceAsync and latest against a slow search API',
  },
  {
    path: 'demos/fetch/',
    title: 'createFetch demo',
    note: 'retries, Retry-After, hedging and the circuit breaker against an in-browser flaky server',
  },
]

/** Scoped packages, in the order llms-full.txt and the Packages list use. */
export const packages = ['otel', 'redis', 'react', 'migrate']

/** `##` sections that are not guides: the reference itself and the README's closing matter. */
const notGuides = new Set(['API', 'More from nightlightmare', 'License'])

/**
 * Every `##` and `###` heading with the first sentence of its first paragraph (headings of level 4
 * and deeper, code, tables, lists and quotes are skipped; the next heading of level 1–3 ends it).
 *
 * @param {string} text
 */
export function sections(text) {
  const lines = text.split(/\r?\n/)
  return headings(text)
    .filter((h) => h.level === 2 || h.level === 3)
    .map((h) => ({ ...h, summary: summary(lines.slice(h.line)) }))
}

function summary(lines) {
  let fence
  const paragraph = []
  // A section that opens with code and has no prose before the next heading is summed up by the
  // first comment of its first code block (`// Opens after 5 consecutive failures, …`).
  const comment = []
  for (const line of lines) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = undefined
      else if (comment.length < 2 && /^\s*\/\/ /.test(line)) comment.push(line)
      else if (comment.length) comment.push('')
      continue
    }
    if (/^ {0,3}#{1,3}[ \t]/.test(line)) break
    if (marker) {
      if (paragraph.length) break
      fence = marker
    } else if (!line.trim() || /^ {0,3}(#{4,6}[ \t]|[-*+>|<]|\d+[.)][ \t])/.test(line)) {
      if (paragraph.length) break
    } else paragraph.push(line.trim())
  }
  if (paragraph.length) return sentence(paragraph.join(' '))
  const text = comment
    .slice(0, comment.indexOf('') === -1 ? undefined : comment.indexOf(''))
    .map((l) => l.replace(/^\s*\/\/ /, ''))
    .join(' ')
  const first = sentence(text.replace(/^[a-z]+ /, (word) => word[0].toUpperCase() + word.slice(1)))
  return !first || /[.!?]$/.test(first) ? first : `${first}.`
}

/** The first sentence of a paragraph, or the paragraph without a trailing colon. */
const sentence = (text) => text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text.replace(/:$/, '')

/**
 * Makes relative links absolute GitHub URLs: files become `blob/main/<path>`, folders
 * `tree/main/<path>`; `#anchor` links become links into `base` when it is given. Code is left
 * alone. Throws when a linked path does not exist.
 *
 * @param {string} text Markdown
 * @param {{ root: URL, dir: string, base?: string }} at `dir` is the Markdown file's folder relative
 *   to the repository root (`''` for the root); `base` is the URL `#anchor` links point into
 */
export const absolutize = (text, { root, dir, base }) =>
  mapLinks(text, (target) => {
    if (external(target)) return target
    if (target.startsWith('#')) return base ? `${base}${target}` : target
    const { path, kind, hash } = repoPath(root, dir, target)
    return `${repo}/${kind}/main/${path}${hash}`
  })

/** Both files' contents for the repository at `root`. */
export function generate(root) {
  const read = (path) => readFileSync(new URL(path, root), 'utf8')
  const readme = read('README.md')
  const all = sections(readme)
  const link = (s) =>
    `- [${s.text.replace(/`/g, '')}](${repo}#${s.anchor}): ${absolutize(s.summary, {
      root,
      dir: '',
      base: repo,
    })}`

  const api = all.filter((s) => s.level === 3 && /^`promisepilot[`/]/.test(s.text))
  const guides = all.filter((s) => s.level === 2 && !notGuides.has(s.text))
  const separate = api.filter((s) => notReExported(readme, s)).map((s) => s.text)
  const fromRoot = api.filter((s) => s.text !== '`promisepilot`' && !separate.includes(s.text))
  const tagline = readme.match(/^\*\*(.+?)\*\*/m)?.[1]
  if (!tagline) throw new Error('README.md: no bold tagline under the badges')

  const index = [
    '# promisepilot',
    '',
    `> ${tagline}`,
    '',
    [
      'Install with `npm i promisepilot`.',
      `Import from \`promisepilot\` or from a subpath (${list(fromRoot.map((s) => s.text))}).`,
      `${list(separate)} ${separate.length > 1 ? 'are' : 'is'} not re-exported from` +
        ' `promisepilot`: import them from their subpath.',
      'Retries, limiters, timeouts and `sleep` take an `AbortSignal` per call, debounced and' +
        ' throttled functions hand `fn` one that aborts when the call is superseded, and every' +
        ' wait stops as soon as its signal aborts.',
    ].join(' '),
    '',
    '## API',
    '',
    ...api.map(link),
    '',
    '## Guides',
    '',
    ...guides.map(link),
    '',
    '## Packages',
    '',
    ...packages.map((dir) => {
      const { name, description } = JSON.parse(read(`packages/${dir}/package.json`))
      return `- [${name}](${repo}/tree/main/packages/${dir}#readme): ${description}`
    }),
    '',
    '## Optional',
    '',
    ...sitePages.map((p) => `- [${p.title}](${site}${p.path}): ${p.note}`),
    `- [All READMEs in one file, on the site](${site}llms-full.txt): the same file as below, served from the docs site`,
    `- [All READMEs in one file](${repo}/blob/main/llms-full.txt): the README above without badges, then every scoped package's README`,
    `- [Changelog](${repo}/blob/main/packages/promisepilot/CHANGELOG.md): release history of the core`,
    `- [Benchmarks](${repo}/blob/main/docs/benchmarks.md): limiter throughput method and results, detailed comparison tables`,
    '',
  ].join('\n')

  const full = [
    absolutize(stripBadges(readme), { root, dir: '' }).trimEnd(),
    ...packages.map((dir) =>
      absolutize(stripBadges(read(`packages/${dir}/README.md`)), {
        root,
        dir: `packages/${dir}`,
      }).trimEnd(),
    ),
  ].join('\n\n')

  return { 'llms.txt': index, 'llms-full.txt': `${full}\n` }
}

/** "`a`, `b` and `c`" */
const list = (items) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items.join('')

/** Whether an API section says its subpath is not re-exported from the root. */
function notReExported(readme, section) {
  const lines = readme.split('\n').slice(section.line)
  const end = lines.findIndex((l) => /^#{1,3} /.test(l))
  const body = lines.slice(0, end === -1 ? undefined : end).join(' ')
  return /not re-exported\s+from\s+`promisepilot`/i.test(body)
}

/**
 * Writes the files, or with `check` compares them with what is on disk.
 *
 * @returns {{ code: number, message: string }}
 */
export function run(root, { check = false } = {}) {
  const stale = []
  for (const [name, content] of Object.entries(generate(root))) {
    const url = new URL(name, root)
    if (!check) writeFileSync(url, content)
    else if (!existsSync(url) || readFileSync(url, 'utf8') !== content) stale.push(name)
  }
  if (stale.length)
    return { code: 1, message: `${stale.join(', ')} out of date: run node scripts/llms.mjs` }
  return {
    code: 0,
    message: check
      ? 'llms ok: llms.txt and llms-full.txt match the READMEs'
      : 'wrote llms.txt, llms-full.txt',
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { code, message } = run(new URL('../', import.meta.url), {
    check: process.argv.includes('--check'),
  })
  ;(code ? console.error : console.log)(message)
  process.exitCode = code
}
