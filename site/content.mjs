// The site's text comes from the repository's docs, read at build time (ADR 44): README sections
// by heading, marker blocks, package READMEs. Links written for GitHub are rewritten for the site,
// and a missing heading, marker, linked path or README anchor fails the build, so a renamed
// heading breaks CI in the PR that renames it, not the live site.
import { readFileSync } from 'node:fs'
import { Marked } from 'marked'
import { createHighlighter } from 'shiki'
import { anchor, external, headings, mapLinks, repoPath } from '../scripts/markdown.mjs'

export const REPO = 'https://github.com/nightlightmare/promisepilot'
export const ROOT = new URL('../', import.meta.url)

/** A repository file's text; `file` is relative to the repository root. */
export const read = (file, root = ROOT) => readFileSync(new URL(file, root), 'utf8')

/**
 * A heading and everything after it up to the next heading of the same or a higher level.
 *
 * @param {string} file relative to the repository root, e.g. `README.md`
 * @param {string} heading the heading's text as written, e.g. "Why" or "`promisepilot/retry`"
 */
export function section(file, heading, root = ROOT) {
  const text = read(file, root)
  const list = headings(text)
  const at = list.findIndex((h) => h.text === heading)
  if (at === -1) throw new Error(`${file}: no heading "${heading}"`)
  const next = list.slice(at + 1).find((h) => h.level <= list[at].level)
  const lines = text.split('\n')
  return lines
    .slice(list[at].line - 1, next ? next.line - 1 : undefined)
    .join('\n')
    .trim()
}

/**
 * The text between `<!-- name:start -->` and `<!-- name:end -->`, trimmed.
 *
 * @param {string} file relative to the repository root
 * @param {string} name e.g. `more-from`
 */
export function block(file, name, root = ROOT) {
  const text = read(file, root)
  const start = text.indexOf(`<!-- ${name}:start -->`)
  const end = text.indexOf(`<!-- ${name}:end -->`)
  if (start === -1 || end < start) throw new Error(`${file}: no block "${name}" (markers missing)`)
  return text.slice(start + `<!-- ${name}:start -->`.length, end).trim()
}

/**
 * Rewrites the links of Markdown taken from `file` for a site page (site paths starting with `/`
 * and external URLs are kept): relative repository paths
 * become GitHub `blob/main` or `tree/main` URLs, `#anchor` links point into `file` on GitHub
 * unless the anchor is a heading of the page itself. Fails when a path or anchor does not exist
 * (anchors are checked in `file` and in linked Markdown files).
 *
 * @param {string} markdown
 * @param {string} file the file the Markdown comes from, relative to the repository root
 * @param {{ page?: string, root?: URL }} [opts] `page`: the whole page's Markdown, whose own
 *   headings stay same-page anchors
 */
export function links(markdown, file, { page = markdown, root = ROOT } = {}) {
  const local = new Set(headings(page).map((h) => h.anchor))
  const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''
  return mapLinks(markdown, (target) => {
    if (external(target) || target.startsWith('/')) return target
    if (target.startsWith('#')) {
      if (local.has(target.slice(1))) return target
      checkAnchor(file, target.slice(1), root)
      return file === 'README.md' ? `${REPO}${target}` : `${REPO}/blob/main/${file}${target}`
    }
    const { path, kind, hash } = repoPath(root, dir, target)
    if (hash && path.endsWith('.md')) checkAnchor(path, hash.slice(1), root)
    if (path === 'README.md') return `${REPO}${hash}`
    return `${REPO}/${kind}/main/${path}${hash}`
  })
}

function checkAnchor(file, id, root) {
  if (!headings(read(file, root)).some((h) => h.anchor === id))
    throw new Error(`${file}: no heading with the anchor #${id}`)
}

const highlighter = await createHighlighter({
  themes: ['github-light', 'github-dark-default'],
  langs: ['ts', 'tsx', 'js', 'json', 'sh', 'md', 'diff'],
})

/**
 * Markdown to HTML: code highlighted by shiki (light and dark themes, switched in CSS), headings
 * with GitHub's anchors as ids, tables wrapped so they scroll on narrow screens, captioned with the
 * heading before them (a second table under one heading gets ", table 2") and with
 * `<th scope="col">` header cells.
 *
 * @param {string} markdown
 */
export function render(markdown) {
  const seen = new Map()
  /** The inline HTML of the last heading and how many tables followed it. */
  let caption = { html: '', tables: 0 }
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth, text }) {
        const base = anchor(text)
        const count = seen.get(base) ?? 0
        seen.set(base, count + 1)
        const id = count ? `${base}-${count}` : base
        const html = this.parser.parseInline(tokens)
        caption = { html, tables: 0 }
        return `<h${depth} id="${id}">${html}</h${depth}>\n`
      },
      code({ text, lang }) {
        const language = highlighter.getLoadedLanguages().includes(lang ?? '') ? lang : 'text'
        return highlighter.codeToHtml(text, {
          lang: language,
          themes: { light: 'github-light', dark: 'github-dark-default' },
          // github-light's orange (parameters) is 3.5:1 on white; Primer's #bc4c00 passes AA.
          colorReplacements: { 'github-light': { '#e36209': '#bc4c00' } },
        })
      },
      table({ header, rows }) {
        const cell = (c, tag) => {
          const align = c.align ? ` align="${c.align}"` : ''
          const scope = tag === 'th' ? ' scope="col"' : ''
          return `<${tag}${scope}${align}>${this.parser.parseInline(c.tokens)}</${tag}>`
        }
        caption.tables += 1
        const title = caption.html
          ? `<caption>${caption.html}${caption.tables > 1 ? `, table ${caption.tables}` : ''}</caption>\n`
          : ''
        const head = `<thead>\n<tr>${header.map((c) => cell(c, 'th')).join('')}</tr>\n</thead>\n`
        const body = rows.length
          ? `<tbody>\n${rows.map((r) => `<tr>${r.map((c) => cell(c, 'td')).join('')}</tr>`).join('\n')}\n</tbody>\n`
          : ''
        // In a focusable box that scrolls horizontally.
        return `<div class="table" tabindex="0"><table>\n${title}${head}${body}</table></div>\n`
      },
    },
  })
  return marked.parse(markdown, { async: false })
}

/**
 * The code a demo shows: the lines between `// #region snippet` and `// #endregion snippet` in
 * `file`, without their common indentation. The page shows exactly the code that runs
 * (docs/design/promo.md Q22); a module without the region fails the build.
 *
 * @param {string} file relative to the repository root, e.g. `site/src/demos/fetch/retries.ts`
 */
export function snippet(file, root = ROOT) {
  const lines = read(file, root).split('\n')
  const start = lines.findIndex((line) => line.trim() === '// #region snippet')
  const end = lines.findIndex((line, i) => i > start && line.trim() === '// #endregion snippet')
  if (start === -1 || end === -1) throw new Error(`${file}: no "// #region snippet" region`)
  const body = lines.slice(start + 1, end)
  const indent = Math.min(
    ...body.filter((line) => line.trim()).map((line) => line.length - line.trimStart().length),
  )
  const code = body.map((line) => line.slice(indent)).join('\n')
  if (!code.trim()) throw new Error(`${file}: the snippet region is empty`)
  return code.replace(/^\n+|\s+$/g, '')
}
