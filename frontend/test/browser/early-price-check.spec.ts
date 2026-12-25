import { expect, test, type Page } from '@playwright/test'

const next = (page: Page, name: string) => page.getByRole('button', { name: `Continue to ${name}` }).click()
const quote = (totalCents: number) => ({
  currency: 'USD', catalogRevisionId: 'r1', lineItems: [], totalCents, duration: { minMinutes: 60, maxMinutes: 90 }, calLink: 'example/detail',
})

test('the price is checked before the last step and not repeated there', async ({ page }) => {
  let requests = 0
  await page.route('**/api/content/quote', async (route) => {
    requests += 1
    await route.fulfill({ json: quote(12_300), headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await page.route('https://app.cal.com/**', (route) => route.abort())
  await page.goto('/booking?category=combo&tier=platinum&size=large-suv')
  await next(page, 'package')
  await next(page, 'add-ons')
  await expect.poll(() => requests).toBe(1)

  // A changed selection needs its own check.
  await page.getByRole('checkbox').first().locator('..').click()
  await expect.poll(() => requests).toBe(2)

  await next(page, 'paint protection')
  await next(page, 'date and time')
  await expect(page.locator('.cal-embed-container')).toBeVisible()
  expect(requests).toBe(2)
})

test('a failed early check is tried again on the last step', async ({ page }) => {
  let requests = 0
  await page.route('**/api/content/quote', async (route) => {
    requests += 1
    if (requests === 1) await route.abort()
    else await route.fulfill({ status: 409, json: {}, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await page.goto('/booking?category=combo&tier=platinum&size=large-suv')
  await next(page, 'package')
  await next(page, 'add-ons')
  await expect.poll(() => requests).toBe(1)
  await next(page, 'paint protection')
  await next(page, 'date and time')
  await expect(page.getByRole('alert').filter({ hasText: /price/i })).toBeVisible()
  expect(requests).toBe(2)
})
