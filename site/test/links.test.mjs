import { describe, expect, it } from 'vitest'
import { read } from '../content.mjs'
import { BASE, ORIGIN, pages } from '../pages.mjs'

const SITE = `${ORIGIN}${BASE}`

/** Files the build writes besides the pages (vite.config.mjs) and each page's Markdown twin. */
const built = new Set([
  ...pages.flatMap((p) => [p.path, `${p.path}index.html`, `${p.path}index.md`]),
  '404.html',
  'sitemap.xml',
  'robots.txt',
  'llms.txt',
  'llms-full.txt',
])

/** Every site URL in a file, as its path below BASE (without query and fragment). */
const siteLinks = (text) =>
  [...text.matchAll(/https:\/\/nightlightmare\.github\.io\/promisepilot\/[^\s)<>"'`]*/g)].map(
    ([href]) => href.slice(SITE.length).replace(/[?#].*$/, ''),
  )

describe('links to the site', () => {
  it('finds site paths in text', () => {
    expect(siteLinks(`<${SITE}> [a](${SITE}demos/fetch/#x) ${SITE}llms-full.txt`)).toEqual([
      '',
      'demos/fetch/',
      'llms-full.txt',
    ])
  })

  for (const file of ['README.md', 'llms.txt', 'packages/promisepilot/package.json']) {
    it(`every site URL in ${file} maps to a built page`, () => {
      const links = siteLinks(read(file))
      expect(links.length).toBeGreaterThan(0)
      expect(links.filter((path) => !built.has(path))).toEqual([])
    })
  }
})
