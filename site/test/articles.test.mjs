import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { frontMatter, isDate, loadArticles } from '../articles.mjs'
import { read } from '../content.mjs'
import { layout, registry, sitemap, writePages } from '../pages.mjs'

const FIXTURES = 'site/test/fixtures/articles'
const options = { sha: '0123456789abcdef', date: '2026-12-18', version: '9.9.9' }
const articles = loadArticles({ dir: `${FIXTURES}/good` })
const tmp = mkdtempSync(join(tmpdir(), 'site-articles-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

/** Parses a fixture from site/test/fixtures/articles/bad/. */
const bad = (name) => () => frontMatter(read(`${FIXTURES}/bad/${name}.md`), name)

describe('front matter', () => {
  it('reads key: value lines between --- fences', () => {
    expect(
      frontMatter('---\ntitle: "A: b"\ndescription: d\ndate: 2026-01-01\n---\n\nBody.\n', 'x'),
    ).toEqual({ meta: { title: 'A: b', description: 'd', date: '2026-01-01' }, body: 'Body.' })
  })

  it('fails on a missing title, a bad date or an unknown key', () => {
    expect(bad('missing-title')).toThrow('missing-title: front matter needs "title"')
    expect(bad('bad-date')).toThrow('bad-date: date "2026-02-30" is not a date (YYYY-MM-DD)')
    expect(bad('unknown-key')).toThrow('unknown-key: unknown front matter key "tags"')
  })

  it('fails on a missing fence, a bad line, a repeated key, an early update or an h1', () => {
    const meta = 'title: t\ndescription: d\ndate: 2026-01-02'
    expect(() => frontMatter('# Title\n', 'x')).toThrow('front matter missing')
    expect(() => frontMatter(`---\n${meta}\n`, 'x')).toThrow('front matter missing')
    expect(() => frontMatter(`---\n${meta}\njust text\n---\n`, 'x')).toThrow(
      'bad front matter line',
    )
    expect(() => frontMatter(`---\n${meta}\ntitle: u\n---\n`, 'x')).toThrow('"title" given twice')
    expect(() => frontMatter(`---\n${meta}\nupdated: 2026-01-01\n---\n`, 'x')).toThrow(
      'updated 2026-01-01 is before date 2026-01-02',
    )
    expect(() => frontMatter(`---\n${meta}\n---\n\n# Again\n`, 'x')).toThrow('use ## and below')
  })

  it('accepts real dates only', () => {
    expect(isDate('2026-02-28')).toBe(true)
    expect(isDate('2028-02-29')).toBe(true)
    expect(isDate('2026-02-29')).toBe(false)
    expect(isDate('2026-1-5')).toBe(false)
    expect(isDate('2026-13-01')).toBe(false)
    expect(isDate('yesterday')).toBe(false)
  })
})

describe('loadArticles', () => {
  it('reads the Markdown files, newest first, then by slug', () => {
    expect(articles.map((a) => [a.slug, a.date])).toEqual([
      ['newest-fixture', '2026-03-01'],
      ['middle-fixture', '2026-02-10'],
      ['second-middle-fixture', '2026-02-10'],
      ['older-fixture', '2026-01-05'],
    ])
    expect(articles[0]).toMatchObject({ title: 'Newest fixture', updated: '2026-03-04' })
  })

  it('is empty for a missing or empty folder', () => {
    expect(loadArticles({ dir: `${FIXTURES}/none` })).toEqual([])
    mkdirSync(join(tmp, 'empty'))
    expect(loadArticles({ root: pathToFileURL(`${tmp}/`), dir: 'empty' })).toEqual([])
  })

  it('fails on a file name that is not a URL slug', () => {
    mkdirSync(join(tmp, 'slug'))
    writeFileSync(
      join(tmp, 'slug/Bad_Name.md'),
      '---\ntitle: t\ndescription: d\ndate: 2026-01-01\n---\n',
    )
    expect(() => loadArticles({ root: pathToFileURL(`${tmp}/`), dir: 'slug' })).toThrow(
      'slug/Bad_Name.md: the file name is the URL',
    )
  })
})

describe('article pages', () => {
  const list = registry(articles)
  const dir = join(tmp, 'pages')
  const { input, markdown } = writePages(dir, options, list)
  const html = (path) => readFileSync(join(dir, path, 'index.html'), 'utf8')

  it('builds /articles/<slug>/ with a canonical URL, a Markdown twin and <time>', () => {
    expect(input['articles/newest-fixture/']).toBe(`${dir}/articles/newest-fixture/index.html`)
    const page = html('articles/newest-fixture/')
    expect(page).toContain(
      '<link rel="canonical" href="https://nightlightmare.github.io/promisepilot/articles/newest-fixture/" />',
    )
    expect(page).toContain('<link rel="alternate" type="text/markdown" href="index.md" />')
    expect(page).toContain('<title>Newest fixture</title>')
    expect(page.match(/<h1/g)).toHaveLength(1)
    expect(page).toContain(
      'Published <time datetime="2026-03-01">2026-03-01</time>, updated <time datetime="2026-03-04">2026-03-04</time>.',
    )
    expect(markdown['articles/newest-fixture/index.md']).toBe(
      '# Newest fixture\n\nPublished 2026-03-01, updated 2026-03-04.\n\nFixture body.\n',
    )
    expect(markdown['articles/older-fixture/index.md']).toContain(
      '[repository link](https://github.com/nightlightmare/promisepilot)',
    )
    expect(html('articles/older-fixture/')).toContain('<h2 id="a-section">A section</h2>')
  })

  it('lists them newest first on /articles/, and the latest three on the home page', () => {
    const index = markdown['articles/index.md']
    expect(index).toMatch(/^# Articles about promisepilot\n\n- \[Newest fixture\]/)
    const order = ['newest', 'middle', 'second-middle', 'older'].map((s) =>
      index.indexOf(`(/promisepilot/articles/${s}-fixture/)`),
    )
    expect(order.every((at, i) => at > (order[i - 1] ?? -1))).toBe(true)
    const home = markdown['index.md']
    expect(home).toContain('## Articles')
    expect(home).toContain('/promisepilot/articles/newest-fixture/')
    expect(home).toContain('/promisepilot/articles/second-middle-fixture/')
    expect(home).not.toContain('/promisepilot/articles/older-fixture/')
    expect(home).toContain('[All articles](/promisepilot/articles/)')
    expect(html('')).toContain('<a href="/promisepilot/articles/">Articles</a>')
  })

  it('puts every article into the sitemap with its date', () => {
    const xml = sitemap(list)
    expect(xml).toContain(
      '<url><loc>https://nightlightmare.github.io/promisepilot/articles/</loc></url>',
    )
    expect(xml).toContain(
      '<url><loc>https://nightlightmare.github.io/promisepilot/articles/newest-fixture/</loc><lastmod>2026-03-04</lastmod></url>',
    )
    expect(xml).toContain(
      '<url><loc>https://nightlightmare.github.io/promisepilot/articles/older-fixture/</loc><lastmod>2026-01-05</lastmod></url>',
    )
  })
})

describe('without articles', () => {
  it('builds no articles page, nav entry or home section', () => {
    const list = registry([])
    expect(list.some((p) => p.path.startsWith('articles/'))).toBe(false)
    const dir = join(tmp, 'none')
    const { input, markdown } = writePages(dir, options, list)
    expect(Object.keys(input).some((k) => k.startsWith('articles'))).toBe(false)
    expect(markdown['index.md']).not.toContain('## Articles')
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).not.toContain('articles/')
    expect(sitemap(list)).not.toContain('articles')
    expect(
      layout({ path: '', title: 't', description: 'd', html: '' }, { ...options, pages: list }),
    ).not.toContain('Articles')
  })
})
