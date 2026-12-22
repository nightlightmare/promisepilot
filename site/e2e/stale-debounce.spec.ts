import { AxeBuilder } from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

const PAGE = '/promisepilot/demos/stale-debounce/'

test.beforeEach(async ({ page }) => {
  page.on('request', (request) => {
    expect(new URL(request.url()).hostname).toBe('localhost')
  })
})

test('Replay at 1× ends with the Stale badge on the left only', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(PAGE)
  await page.getByRole('button', { name: 'Replay' }).click()
  await expect(page.getByRole('status')).toHaveText('Replay finished.', { timeout: 10_000 })
  const naive = page.locator('[data-side="naive"]')
  const fixed = page.locator('[data-side="fixed"]')
  await expect(naive.getByRole('searchbox')).toHaveValue('promise')
  await expect(fixed.getByRole('searchbox')).toHaveValue('promise')
  await expect(naive.locator('[data-badge]')).toHaveText(
    'Stale: results for "pro", input is "promise"',
  )
  await expect(fixed.locator('[data-badge]')).toBeHidden()
  await expect(fixed.locator('[data-caption]')).toHaveText('Results for "promise"')
  await expect(fixed.locator('[data-timeline]')).toContainText('aborted: "pro"')
  await expect(naive.locator('[data-timeline]')).not.toContainText('aborted')
  // The filled-in demo (badge, results, timelines) is accessible too, not only the empty page.
  const { violations } = await new AxeBuilder({ page }).include('.demo').analyze()
  expect(violations.map((v) => v.id)).toEqual([])
  expect(errors).toEqual([])
})

test('latest mode never shows the badge either', async ({ page }) => {
  await page.goto(PAGE)
  await page.getByRole('radio', { name: 'latest behind the same timer' }).check()
  await page.getByRole('button', { name: 'Replay' }).click()
  await expect(page.getByRole('status')).toHaveText('Replay finished.', { timeout: 10_000 })
  await expect(page.locator('[data-side="naive"] [data-badge]')).toBeVisible()
  await expect(page.locator('[data-side="fixed"] [data-badge]')).toBeHidden()
  await expect(page.locator('[data-side="fixed"] [data-caption]')).toHaveText(
    'Results for "promise"',
  )
})

test('keyboard only: Tab to Replay, Enter', async ({ page }) => {
  await page.goto(PAGE)
  const replay = page.getByRole('button', { name: 'Replay' })
  // Tab through the page until Replay has the focus, as a keyboard user would.
  for (let i = 0; i < 30; i++) {
    // oxlint-disable-next-line no-await-in-loop
    if (await replay.evaluate((el) => el === document.activeElement)) break
    // oxlint-disable-next-line no-await-in-loop
    await page.keyboard.press('Tab')
  }
  await expect(replay).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toHaveText('Replay finished.', { timeout: 10_000 })
  await expect(page.locator('[data-side="naive"] [data-badge]')).toBeVisible()
})

test('free typing and Reset work', async ({ page }) => {
  await page.goto(PAGE)
  await page.getByLabel('Search with promisepilot').fill('promisep')
  await expect(page.locator('[data-side="fixed"] [data-caption]')).toHaveText(
    'Results for "promisep"',
  )
  await expect(page.locator('[data-side="fixed"] [data-results]')).toHaveText('promisepilot')
  await page.getByRole('button', { name: 'Reset' }).click()
  await expect(page.getByLabel('Search with promisepilot')).toHaveValue('')
  await expect(page.locator('[data-side="fixed"] [data-caption]')).toHaveText('No results yet')
})
