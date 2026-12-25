import { expect, test, type Page } from '@playwright/test'

const PHOTO = { contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"/>' }
const FIRST_PHOTO = /vehicle1-(before|after)/

const photoId = (url: string) => new URL(url).pathname.split('/').at(-1)!

function recordRequests(page: Page) {
  const requested = new Set<string>()
  page.on('request', (request) => requested.add(photoId(request.url())))
  // Match on src: currentSrc stays empty until a photo has loaded.
  return async () => (await page.locator('.gallery-card img').evaluateAll((images) => images
    .filter((image) => image.getBoundingClientRect().top > window.innerHeight)
    .map((image) => (image as HTMLImageElement).src)))
    .filter((source) => requested.has(photoId(source))).length
}

test('offscreen gallery photos wait for the first photo, then load ahead of scrolling', async ({ page }) => {
  let finishPhotos = () => {}
  const photosHeld = new Promise<void>((resolve) => { finishPhotos = resolve })
  await page.route('https://res.cloudinary.com/**', async (route) => {
    await photosHeld
    await route.fulfill(PHOTO)
  })
  const offscreenRequests = recordRequests(page)

  await page.goto('/gallery', { waitUntil: 'commit' })
  await expect(page.locator('.gallery-card img')).toHaveCount(24)
  // Give the browser's own lazy loading time to start on anything it is going to fetch.
  await page.waitForTimeout(1500)
  expect(await offscreenRequests()).toBe(0)

  finishPhotos()
  await expect.poll(offscreenRequests).toBeGreaterThan(0)
})

test('a first photo that never arrives stops holding back the others', async ({ page }) => {
  await page.route('https://res.cloudinary.com/**', (route) => FIRST_PHOTO.test(route.request().url())
    ? undefined // left hanging
    : route.fulfill(PHOTO))
  const offscreenRequests = recordRequests(page)

  await page.goto('/gallery', { waitUntil: 'commit' })
  await expect(page.locator('.gallery-card img')).toHaveCount(24)
  await page.waitForTimeout(1500)
  expect(await offscreenRequests()).toBe(0)
  await expect.poll(offscreenRequests, { timeout: 20_000 }).toBeGreaterThan(0)
})

test('gallery photos still load on scroll when the first photo fails', async ({ page }) => {
  await page.route('https://res.cloudinary.com/**', (route) => FIRST_PHOTO.test(route.request().url())
    ? route.abort()
    : route.fulfill(PHOTO))
  await page.goto('/gallery')

  const last = page.locator('.gallery-card img').last()
  await last.scrollIntoViewIfNeeded()
  await expect.poll(() => last.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
})

test('every gallery photo is in the server HTML and only the first is preloaded', async ({ request }) => {
  const html = await (await request.get('/gallery')).text()
  const images = html.match(/<img[^>]+res\.cloudinary\.com[^>]*>/g) ?? []
  expect(images.filter((image) => /\salt="[^"]+"/.test(image) && /\ssrc="/.test(image)).length).toBe(24)
  // The first card is a comparison, so it has two images.
  expect((html.match(/<link rel="preload" as="image"[^>]+res\.cloudinary\.com/g) ?? []).length).toBe(2)
})
