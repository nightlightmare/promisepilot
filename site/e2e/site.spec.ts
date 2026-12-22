import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AxeBuilder } from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

const BASE = '/promisepilot/'
const dist = fileURLToPath(new URL('../dist/', import.meta.url))

/** Every page in the sitemap, as a path below the origin, plus the 404 page. */
const pages = [
  ...[...readFileSync(join(dist, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    ([, loc]) => new URL(loc ?? '').pathname,
  ),
  `${BASE}404.html`,
]

const htmlFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return htmlFiles(path)
    return name.endsWith('.html') ? [path] : []
  })

for (const [path, colorScheme] of pages.flatMap((p) => [
  [p, 'light'] as const,
  [p, 'dark'] as const,
])) {
  test(`${path} (${colorScheme}) loads cleanly, stays on this origin and passes axe`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme })
    const errors: string[] = []
    const foreign: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (request) => {
      const { hostname } = new URL(request.url())
      if (hostname !== 'localhost') foreign.push(request.url())
    })
    await page.goto(path)
    await expect(page.locator('h1')).toHaveCount(1)
    // Every table is captioned and every overflowing code block can be scrolled by keyboard.
    expect(await page.locator('table:not(:has(> caption))').count()).toBe(0)
    const stuck = await page
      .locator('pre')
      .evaluateAll(
        (pres) =>
          pres.filter((pre) => pre.scrollWidth > pre.clientWidth && pre.tabIndex !== 0).length,
      )
    expect(stuck).toBe(0)
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
      .analyze()
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([])
    expect(errors).toEqual([])
    expect(foreign).toEqual([])
  })
}

test('the skip link moves focus to main', async ({ page }) => {
  await page.goto(BASE)
  await page.keyboard.press('Tab')
  await expect(page.locator('a.skip')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('main')).toBeFocused()
})

test('every page in the sitemap has an index.md twin', async ({ request }) => {
  const twins = await Promise.all(
    pages
      .filter((p) => p.endsWith('/'))
      .map(async (path) => {
        const response = await request.get(`${path}index.md`)
        return {
          path,
          status: response.status(),
          heading: (await response.text()).startsWith('# '),
        }
      }),
  )
  expect(twins.filter((t) => t.status !== 200 || !t.heading)).toEqual([])
})

test('every internal link in site/dist resolves to a built file', () => {
  const missing: string[] = []
  for (const file of htmlFiles(dist)) {
    const html = readFileSync(file, 'utf8')
    for (const [, target = ''] of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      if (/^[a-z][a-z\d+.-]*:|^\/\/|^#/i.test(target)) continue
      const clean = target.replace(/[#?].*$/, '')
      const path = clean.startsWith('/')
        ? clean.startsWith(BASE)
          ? join(dist, clean.slice(BASE.length))
          : ''
        : join(file, '..', clean)
      const resolved =
        path.endsWith('/') || (path && existsSync(path) && statSync(path).isDirectory())
          ? join(path, 'index.html')
          : path
      if (!resolved || !existsSync(resolved)) missing.push(`${relative(dist, file)}: ${target}`)
    }
  }
  expect(missing).toEqual([])
})
