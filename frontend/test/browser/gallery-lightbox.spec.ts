import { expect, test } from '@playwright/test'

test.describe('gallery lightbox', () => {
  test('zoom, pan and navigation leave the cards behind the photo alone', async ({ page }) => {
    await page.goto('/gallery', { waitUntil: 'domcontentloaded' })

    const opener = page.getByRole('button', { name: /^View / }).first()
    await opener.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const position = dialog.getByText(/^\d+ of \d+$/)
    const firstPosition = await position.innerText()

    // framer-motion measures every card whenever one of them renders.
    await page.evaluate(() => {
      const state = window as unknown as { cardMeasurements: number }
      state.cardMeasurements = 0
      const measure = Element.prototype.getBoundingClientRect
      Element.prototype.getBoundingClientRect = function () {
        if (this.classList.contains('gallery-card')) state.cardMeasurements++
        return measure.call(this)
      }
    })

    const image = dialog.locator('img')
    const origin = () => image.evaluate((element) => element.style.transformOrigin)
    await dialog.getByRole('button', { name: /^Zoom in/ }).click()
    await expect(image).toHaveClass(/scale-\[2\.5\]/)

    const box = (await dialog.locator('.cursor-zoom-out').boundingBox())!
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5)
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.75, { steps: 10 })
    await expect.poll(async () => (await origin()).split(' ').map((part) => Math.round(parseFloat(part)))).toEqual([25, 75])
    const panned = await origin()

    // Arrow keys work while the dialog itself has focus, and reset the zoom.
    await dialog.focus()
    await page.keyboard.press('ArrowRight')
    await expect(position).not.toHaveText(firstPosition)
    await page.keyboard.press('ArrowLeft')
    await expect(position).toHaveText(firstPosition)
    await expect(dialog.getByRole('button', { name: /^Zoom in/ })).toHaveAttribute('aria-pressed', 'false')

    // The pan position is kept when the photo is zoomed again. Keyboard, so the mouse stays put.
    await dialog.getByRole('button', { name: /^Zoom in/ }).press('Enter')
    await expect(image).toHaveClass(/scale-\[2\.5\]/)
    expect(await origin()).toBe(panned)

    expect(await page.evaluate(() => (window as unknown as { cardMeasurements: number }).cardMeasurements)).toBe(0)

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()

    await opener.press('Enter')
    await dialog.getByRole('button', { name: /^Zoom in/ }).press('Enter')
    await expect(image).toHaveClass(/scale-\[2\.5\]/)
    expect(await origin()).toBe(panned)
  })

  test('swiping moves between photos', async ({ page, hasTouch }) => {
    test.skip(!hasTouch, 'touch only')
    await page.goto('/gallery', { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: /^View / }).first().click()

    const position = page.getByRole('dialog').getByText(/^\d+ of \d+$/)
    const firstPosition = await position.innerText()
    const swipe = async (from: number, to: number) => {
      const touch = (clientX: number) => ({ changedTouches: [{ identifier: 0, clientX, clientY: 300 }] })
      await position.dispatchEvent('touchstart', touch(from))
      await position.dispatchEvent('touchmove', touch(to))
      await position.dispatchEvent('touchend', touch(to))
    }

    await swipe(300, 100)
    await expect(position).not.toHaveText(firstPosition)
    await swipe(100, 300)
    await expect(position).toHaveText(firstPosition)
  })
})
