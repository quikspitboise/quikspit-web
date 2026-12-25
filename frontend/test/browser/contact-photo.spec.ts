import { expect, test } from '@playwright/test'

test('a photo too large for the backend is made smaller before it is sent', async ({ page }) => {
  await page.route('**/api/health', (route) => route.abort())
  await page.addInitScript(() => {
    const originalFetch = window.fetch
    window.fetch = async (input, init) => {
      if (!String(input).endsWith('/api/contact')) return originalFetch(input, init)
      const image = (init?.body as FormData).get('image') as File
      const { width, height } = await createImageBitmap(image)
      Object.assign(window, { sentPhoto: { name: image.name, type: image.type, size: image.size, ratio: width / height } })
      return new Response('{}', { status: 200 })
    }
  })
  await page.goto('/contact', { waitUntil: 'networkidle' })

  const photo = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 3000
    canvas.height = 1500
    const context = canvas.getContext('2d')!
    const pixels = context.createImageData(canvas.width, canvas.height)
    let seed = 1
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (seed * 16807) % 2147483647
      pixels.data.fill(seed % 256, i, i + 3)
      pixels.data[i + 3] = 255
    }
    context.putImageData(pixels, 0, 0)
    // Noise compresses badly; trailing bytes after the image bring it to 4.8 MB.
    const image = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.5))
    const size = 4.8 * 1024 * 1024
    const file = new File([image!, new Uint8Array(Math.max(0, size - image!.size))], 'car.jpeg', { type: 'image/jpeg' })
    const input = document.querySelector<HTMLInputElement>('[name=image]')!
    const transfer = new DataTransfer()
    transfer.items.add(file)
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    return { size: file.size }
  })
  expect(photo.size).toBeGreaterThan(4.5 * 1024 * 1024)
  expect(photo.size).toBeLessThan(5 * 1024 * 1024)

  await page.locator('[name=name]').fill('Test')
  await page.locator('[name=email]').fill('test@example.test')
  await page.locator('[name=message]').fill('Hello')
  await page.locator('form button[type=submit]').click()

  await expect.poll(() => page.evaluate(() => (window as { sentPhoto?: unknown }).sentPhoto)).toMatchObject({
    name: 'car.jpg',
    type: 'image/jpeg',
    ratio: 2,
  })
  const sent = await page.evaluate(() => (window as unknown as { sentPhoto: { size: number } }).sentPhoto.size)
  expect(sent).toBeLessThanOrEqual(4 * 1024 * 1024)
})
