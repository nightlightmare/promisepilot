import { readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { snippet } from '../content.mjs'
import { demoPages, snippetModules } from '../demos.mjs'
import { BASE, layout, pages } from '../pages.mjs'

/** The text a reader sees in `html`: tags dropped, entities decoded. */
const text = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([\da-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&(lt|gt|quot|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', amp: '&' })[e])

describe.each(demoPages)('$path', (page) => {
  const { markdown, html } = page.body()
  const modules = snippetModules[page.path]

  it('is registered, linked from the home page and the nav, and has a Markdown twin', () => {
    expect(pages).toContain(page)
    const options = { sha: '', date: '', version: '0.0.0' }
    const home = pages.find((p) => p.path === '')
    expect(home?.body({ ...options, pages }).markdown).toContain(
      `](${BASE}${page.path}): ${page.card}`,
    )
    const other = layout({ path: '', title: 't', description: 'd', html: '' }, options)
    expect(other).toContain(`<a href="${BASE}${page.path}">${page.nav}</a>`)
    const own = layout({ ...page, html: '' }, options)
    expect(own).toContain(`<a href="${BASE}${page.path}" aria-current="page">`)
    expect(own).toContain('<link rel="alternate" type="text/markdown" href="index.md" />')
    expect(own).toContain(`<script type="module" src="../../../${page.script}"></script>`)
  })

  it('runs a script and has its own HTML', () => {
    expect(page.script).toMatch(/^src\/demos\/.+\/main\.ts$/)
    expect(html).toContain(`<h1>${page.title}</h1>`)
    expect(markdown.startsWith(`# ${page.title}\n`)).toBe(true)
  })

  it.each(modules)('shows the snippet region of %s verbatim', (file) => {
    const code = snippet(file)
    expect(code.length).toBeGreaterThan(0)
    expect(markdown).toContain(`\`\`\`ts\n${code}\n\`\`\``)
    expect(text(html)).toContain(code)
  })

  it('lists every module with a snippet region of its folder', () => {
    const dir = `site/${page.script.slice(0, page.script.lastIndexOf('/'))}`
    const withRegion = readdirSync(new URL(`../${dir.slice(5)}`, import.meta.url))
      .map((name) => `${dir}/${name}`)
      .filter((file) => {
        try {
          return Boolean(snippet(file))
        } catch {
          return false
        }
      })
    expect(withRegion.toSorted()).toEqual(modules.toSorted())
  })
})

describe('the fetch demo', () => {
  it('has the tabs of the scenarios main.ts runs, in the same order', async () => {
    const { SCENARIOS } = await import('../src/demos/fetch/model.ts')
    const { fetchScenarios } = await import('../demos.mjs')
    expect(fetchScenarios).toEqual(
      SCENARIOS.map(({ id, label, module }) => ({ id, label, module })),
    )
  })

  it('shows the README’s "What is retried" paragraph and fails when it is gone', async () => {
    const { fetchDemo, paragraph } = await import('../demos.mjs')
    expect(fetchDemo.body().markdown).toContain(paragraph('Wrapped fetch', '**What is retried.**'))
    expect(() => paragraph('Wrapped fetch', '**Nothing like this.**')).toThrow(
      'no paragraph starting with',
    )
  })
})
