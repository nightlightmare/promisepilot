// The articles slot (docs/design/promo.md Q14): `site/content/articles/<slug>.md` becomes
// `/articles/<slug>/`, listed newest first on `/articles/` and (the latest three) on the home
// page. The maintainer writes the articles; with none, no page, nav entry or home section exists.
//
// Front matter is `key: value` lines between `---` fences, parsed here without a YAML library:
// `title`, `description` and `date` (YYYY-MM-DD) are required, `updated` is optional; any other
// key, a bad date or a malformed line fails the build.
import { readdirSync } from 'node:fs'
import { headings } from '../scripts/markdown.mjs'
import { links, read, ROOT } from './content.mjs'

export const ARTICLES = 'site/content/articles'

const KEYS = ['title', 'description', 'date', 'updated']
const REQUIRED = ['title', 'description', 'date']

/** Whether `value` is a real calendar date written as YYYY-MM-DD. */
export const isDate = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value)

/**
 * Splits an article into its front matter and body.
 *
 * @param {string} text the file's contents
 * @param {string} file for error messages
 * @returns {{ meta: { title: string, description: string, date: string, updated?: string },
 *   body: string }}
 */
export function frontMatter(text, file) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  const end = lines.indexOf('---', 1)
  if (lines[0] !== '---' || end === -1)
    throw new Error(`${file}: front matter missing (start the file with --- and key: value lines)`)
  /** @type {Record<string, string>} */
  const meta = {}
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue
    const match = line.match(/^([A-Za-z][\w-]*):\s*(.*?)\s*$/)
    if (!match) throw new Error(`${file}: bad front matter line "${line}" (expected key: value)`)
    const [, key = '', raw = ''] = match
    if (!KEYS.includes(key))
      throw new Error(`${file}: unknown front matter key "${key}" (allowed: ${KEYS.join(', ')})`)
    if (key in meta) throw new Error(`${file}: front matter key "${key}" given twice`)
    meta[key] = raw.replace(/^(["'])(.*)\1$/, '$2')
  }
  for (const key of REQUIRED)
    if (!meta[key]) throw new Error(`${file}: front matter needs "${key}"`)
  for (const key of ['date', 'updated'])
    if (key in meta && !isDate(meta[key]))
      throw new Error(`${file}: ${key} "${meta[key]}" is not a date (YYYY-MM-DD)`)
  if (meta.updated && meta.updated < meta.date)
    throw new Error(`${file}: updated ${meta.updated} is before date ${meta.date}`)
  const body = lines
    .slice(end + 1)
    .join('\n')
    .trim()
  if (headings(body).some((h) => h.level === 1))
    throw new Error(`${file}: the title comes from the front matter; use ## and below in the body`)
  return { meta: /** @type {any} */ (meta), body }
}

/**
 * Every article in `site/content/articles/` (or `dir`), newest first (by `date`, then slug).
 *
 * @param {{ root?: URL, dir?: string }} [options] `dir` relative to `root`
 * @returns {{ slug: string, file: string, title: string, description: string, date: string,
 *   updated?: string, body: string }[]}
 */
export function loadArticles({ root = ROOT, dir = ARTICLES } = {}) {
  let names = []
  try {
    names = readdirSync(new URL(`${dir}/`, root))
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return []
    throw error
  }
  return names
    .filter((name) => name.endsWith('.md'))
    .map((name) => {
      const slug = name.slice(0, -'.md'.length)
      const file = `${dir}/${name}`
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))
        throw new Error(`${file}: the file name is the URL; use lowercase letters, digits and -`)
      const { meta, body } = frontMatter(read(file, root), file)
      return { slug, file, ...meta, body }
    })
    .toSorted((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug))
}

const dated = (a) =>
  `Published ${a.date}${a.updated && a.updated !== a.date ? `, updated ${a.updated}` : ''}.`

const time = (date) => `<time datetime="${date}">${date}</time>`

/**
 * The registry entries for the articles: `/articles/` and one page per article. None without
 * articles.
 *
 * @param {ReturnType<typeof loadArticles>} articles newest first
 * @param {{ base: string, render: (markdown: string) => string, escape: (s: string) => string,
 *   root?: URL }} helpers
 */
export function articlePages(articles, { base, render, escape, root = ROOT }) {
  if (!articles.length) return []
  const index = {
    path: 'articles/',
    nav: 'Articles',
    title: 'Articles about promisepilot',
    description:
      'Articles about promisepilot: retries, rate limits, async debounce, timeouts and cancellation with AbortSignal in TypeScript.',
    body: () => ({
      markdown: ['# Articles about promisepilot', articleList(articles, base)].join('\n\n'),
    }),
  }
  const each = articles.map((a) => ({
    path: `articles/${a.slug}/`,
    title: a.title,
    description: a.description,
    lastmod: a.updated ?? a.date,
    article: a,
    body() {
      const body = links(a.body, a.file, { root })
      const markdown = [`# ${a.title}`, dated(a), body].join('\n\n')
      const stamp = `<p class="dated">Published ${time(a.date)}${
        a.updated && a.updated !== a.date ? `, updated ${time(a.updated)}` : ''
      }.</p>`
      const html = `<article>\n<h1>${escape(a.title)}</h1>\n${stamp}\n${render(body)}</article>`
      return { markdown, html }
    },
  }))
  return [index, ...each]
}

/**
 * A Markdown list of articles, newest first: link, date and description.
 *
 * @param {ReturnType<typeof loadArticles>} articles
 * @param {string} base the site's base path
 */
export const articleList = (articles, base) =>
  articles
    .map((a) => `- [${a.title}](${base}articles/${a.slug}/) (${a.date}): ${a.description}`)
    .join('\n')
