import { AxeBuilder } from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

const PAGE = '/promisepilot/demos/fetch/'

test.beforeEach(async ({ page }) => {
  page.on('request', (request) => {
    expect(new URL(request.url()).hostname).toBe('localhost')
  })
})

// The event kinds each tab's "Send 20 requests" must log (text of the log lines).
const expected: [tab: string, texts: string[]][] = [
  ['Retries', ['fetch start', 'fetch attempt', 'fetch wait backoff', 'fetch finish', 'HTTP 503']],
  ['Retry-After', ['fetch wait backoff 2000 ms', 'HTTP 429']],
  ['Hedging', ['fetch attempt 1: aborted (AbortError)', 'fetch finish: HTTP 200 (success)']],
  [
    'Circuit breaker',
    ['breaker → open', 'BreakerOpenError, retryAfter', 'breaker → half-open', 'breaker start'],
  ],
]

for (const [tab, texts] of expected) {
  test(`${tab}: Send 20 requests finishes and logs the expected events`, async ({ page }) => {
    test.setTimeout(60_000)
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(PAGE)
    await page.getByRole('tab', { name: tab }).click()
    await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tabpanel', { name: tab })).toBeVisible()
    await page.getByRole('button', { name: 'Send 20 requests' }).click()
    await expect(page.locator('#demo-status')).toHaveText(/^Done: \d+ succeeded, \d+ failed\.$/, {
      timeout: 40_000,
    })
    const log = page.locator('#demo-log')
    await Promise.all(texts.map((text) => expect(log).toContainText(text)))
    const done = Number(await page.locator('#summary-succeeded').textContent())
    const failed = Number(await page.locator('#summary-failed').textContent())
    expect(done + failed).toBe(20)
    expect(Number(await page.locator('#summary-requests').textContent())).toBeGreaterThan(0)
    const { violations } = await new AxeBuilder({ page }).include('.demo').analyze()
    expect(violations.map((v) => v.id)).toEqual([])
    expect(errors).toEqual([])
  })
}

test('tabs follow the ARIA tabs pattern with the keyboard', async ({ page }) => {
  await page.goto(PAGE)
  const first = page.getByRole('tab', { name: 'Retries' })
  await first.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Retry-After' })).toBeFocused()
  await expect(page.getByRole('tab', { name: 'Retry-After' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(page.getByLabel('Fails with')).toHaveValue('429')
  await expect(page.getByRole('combobox', { name: 'Retry-After' })).toHaveValue('2')
  await page.keyboard.press('End')
  await expect(page.getByRole('tab', { name: 'Circuit breaker' })).toBeFocused()
  await expect(page.getByLabel('Outage: every request fails')).toBeChecked()
  await page.keyboard.press('ArrowRight')
  await expect(first).toBeFocused()
  await expect(page.getByRole('tabpanel', { name: 'Retries' })).toBeVisible()
  await expect(page.getByRole('tabpanel', { name: 'Circuit breaker' })).toBeHidden()
})

test('keyboard only: Send 1 request, then Reset and New seed', async ({ page }) => {
  await page.goto(PAGE)
  await page.getByRole('button', { name: 'Send 1 request' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#demo-status')).toHaveText(/^Done: /, { timeout: 20_000 })
  await expect(page.locator('#demo-log li')).not.toHaveCount(0)
  await page.getByRole('button', { name: 'Reset' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('#demo-log li')).toHaveCount(0)
  await expect(page.locator('#server-seen')).toHaveText('0')
  await page.getByRole('button', { name: 'New seed' }).click()
  await expect(page.locator('#demo-status')).toHaveText(/^New seed: \d+\.$/)
})
