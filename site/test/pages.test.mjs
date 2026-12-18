import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  apiReference,
  commit,
  layout,
  pages,
  robots,
  sitemap,
  url,
  verification,
  writePages,
} from '../pages.mjs'

const options = { sha: '0123456789abcdef', date: '2026-12-18', version: '9.9.9' }

describe('verification', () => {
  it('accepts a plain token and ignores anything else', () => {
    expect(verification('abc_DEF-123')).toBe('abc_DEF-123')
    expect(verification('"><script>')).toBe('')
    expect(verification('a b')).toBe('')
    expect(verification('')).toBe('')
    expect(verification(undefined)).toBe('')
  })

  it('adds the meta tag only for a valid token', () => {
    const page = { path: '', title: 't', description: 'd', html: '' }
    expect(layout(page, { ...options, googleSiteVerification: 'tok_en-1' })).toContain(
      '<meta name="google-site-verification" content="tok_en-1" />',
    )
    expect(layout(page, { ...options, googleSiteVerification: 'x" onload="y' })).not.toContain(
      'google-site-verification',
    )
  })
})

describe('layout', () => {
  const html = layout(
    { path: 'demos/fetch/', title: 'A & B', description: 'D "q"', html: '<p>x</p>' },
    options,
  )

  it('has the head tags for search and agents', () => {
    expect(html).toContain('<html lang="en">')
    expect(html).toContain('<title>A &amp; B</title>')
    expect(html).toContain('<meta name="description" content="D &quot;q&quot;" />')
    expect(html).toContain(
      '<link rel="canonical" href="https://nightlightmare.github.io/promisepilot/demos/fetch/" />',
    )
    expect(html).toContain('<link rel="alternate" type="text/markdown" href="index.md" />')
    expect(html).toContain('<meta property="og:title" content="A &amp; B" />')
    expect(html).toContain('<meta name="twitter:description" content="D &quot;q&quot;" />')
    expect(html).toMatch(/http-equiv="Content-Security-Policy" content="default-src 'self';/)
    expect(html).toContain('href="../../../src/style.css"')
  })

  it('has a skip link, landmarks and the footer', () => {
    expect(html).toContain('<a class="skip" href="#main">Skip to content</a>')
    expect(html).toContain('<main id="main" tabindex="-1">')
    expect(html).toContain('<nav aria-label="Site">')
    expect(html).toContain('href="https://github.com/nightlightmare/llmmend"')
    expect(html).toContain(
      'Built from commit <a href="https://github.com/nightlightmare/promisepilot/commit/0123456789abcdef"><code>0123456</code></a> on 2026-12-18.',
    )
    expect(html).toContain(
      'Latest release on npm: <a href="https://www.npmjs.com/package/promisepilot">9.9.9</a>.',
    )
    expect(html).toContain(
      'No cookies, no analytics. The demos run in your browser and send nothing.',
    )
  })

  it('has no canonical URL or Markdown twin on the 404 page', () => {
    const notFound = layout({ path: null, title: 't', description: 'd', html: '' }, options)
    expect(notFound).not.toContain('rel="canonical"')
    expect(notFound).not.toContain('text/markdown')
  })
})

describe('commit', () => {
  it('uses GITHUB_SHA when set', () => {
    const head = commit({}).sha
    expect(head).toMatch(/^[0-9a-f]{40}$/)
    expect(commit({ GITHUB_SHA: head })).toEqual(commit({}))
  })
})

describe('sitemap and robots', () => {
  it('lists every registered page', () => {
    const xml = sitemap()
    for (const page of pages) expect(xml).toContain(`<loc>${url(page.path)}</loc>`)
    expect(xml.match(/<url>/g)).toHaveLength(pages.length)
  })

  it('allows everything and names the sitemap', () => {
    expect(robots()).toBe(
      'User-agent: *\nAllow: /\n\nSitemap: https://nightlightmare.github.io/promisepilot/sitemap.xml\n',
    )
  })
})

describe('pages', () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-pages-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('writes each page, 404.html and the Markdown twins', () => {
    const { input, markdown } = writePages(dir, options)
    expect(Object.keys(input).toSorted()).toEqual(
      [...pages.map((p) => p.path || 'index'), '404'].toSorted(),
    )
    expect(readFileSync(join(dir, '404.html'), 'utf8')).toContain('<h1>Page not found</h1>')
    expect(Object.keys(markdown)).toEqual(pages.map((p) => `${p.path}index.md`))
  })

  it('home: tagline, install, Why and the API reference from the READMEs', () => {
    const { markdown } = writePages(dir, options)
    const home = markdown['index.md']
    expect(home).toMatch(/^# promisepilot: retry, rate limit/)
    expect(home).toContain('**Retry, rate limiting, concurrency')
    expect(home).toContain('```sh\nnpm install promisepilot\n```')
    expect(home).toContain('## Why')
    expect(home).not.toContain('img.shields.io')
    expect(home).toContain(
      '[Comparison](https://github.com/nightlightmare/promisepilot#comparison)',
    )
    expect(home).toContain(
      '- [promisepilot/retry](https://github.com/nightlightmare/promisepilot#promisepilotretry): ',
    )
    expect(home).toContain(
      '- [@promisepilot/react](https://github.com/nightlightmare/promisepilot/tree/main/packages/react#readme): ',
    )
  })

  it('the API reference covers every subpath section and scoped package', () => {
    const names = apiReference().map((a) => a.name)
    expect(names).toContain('promisepilot/fetch')
    expect(names).toContain('promisepilot/testing')
    expect(names.slice(-4)).toEqual([
      '@promisepilot/otel',
      '@promisepilot/redis',
      '@promisepilot/react',
      '@promisepilot/migrate',
    ])
    for (const a of apiReference()) expect(a.note).not.toBe('')
  })
})
