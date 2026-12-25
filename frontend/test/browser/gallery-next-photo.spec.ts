import { expect, test } from '@playwright/test'

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

for (const saveData of [false, true]) {
  test(`the lightbox ${saveData ? 'does not fetch' : 'fetches'} the next photo early ${saveData ? 'with data saver on' : 'once the current one has loaded'}`, async ({ page }) => {
    await page.addInitScript((value) => {
      Object.defineProperty(Navigator.prototype, 'connection', { configurable: true, get: () => ({ saveData: value }) })
    }, saveData)
    await page.route('https://res.cloudinary.com/**', (route) => route.fulfill({ contentType: 'image/png', body: PIXEL }))
    await page.goto('/gallery')

    const dialog = page.getByRole('dialog')
    await expect(async () => {
      await page.locator('.gallery-card button').first().click()
      await expect(dialog).toBeVisible({ timeout: 500 })
    }).toPass()
    const preloads = dialog.locator('[hidden] img')
    if (saveData) {
      await expect(dialog.locator('img').first()).toHaveJSProperty('complete', true)
      await expect(preloads).toHaveCount(0)
      return
    }

    // Opening the next photo shows exactly what was fetched for it.
    await expect(preloads.first()).toHaveJSProperty('complete', true)
    const early = await preloads.evaluateAll((images) => images.map((image) => (image as HTMLImageElement).currentSrc).sort())
    // Phones hide this button and swipe instead, so do not require it to be visible.
    await dialog.locator('[aria-label="Next photo"]').dispatchEvent('click')
    await expect.poll(() => dialog.locator('img').evaluateAll((images) => images
      .filter((image) => !image.closest('[hidden]'))
      .map((image) => (image as HTMLImageElement).currentSrc)
      .sort())).toEqual(early)
  })
}
