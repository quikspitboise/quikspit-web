import { expect, test } from '@playwright/test'

test('the contact form wakes the backend once, and only when it is used', async ({ page }) => {
  let wakeUps = 0
  await page.route('**/api/health', async (route) => {
    wakeUps += 1
    await route.abort()
  })
  await page.goto('/contact', { waitUntil: 'networkidle' })
  expect(wakeUps).toBe(0)

  await page.locator('[name=name]').fill('Test')
  await page.locator('[name=email]').fill('test@example.test')
  await expect.poll(() => wakeUps).toBe(1)
  await page.locator('[name=message]').fill('Hello')
  expect(wakeUps).toBe(1)
})
