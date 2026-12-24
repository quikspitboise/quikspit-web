import { expect, test, type Page } from '@playwright/test'

// Set by the Clerk SDK itself, so it survives minification.
const CLERK_MARKER = '__clerk_publishable_key'

async function loadsClerk(page: Page, path: string) {
  const bodies: Promise<string>[] = []
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') {
      bodies.push(response.text().catch(() => ''))
    }
  })
  await page.goto(path, { waitUntil: 'networkidle' })
  const scripts = await Promise.all(bodies)
  page.removeAllListeners('response')
  return scripts.some((script) => script.includes(CLERK_MARKER))
}

test('only auth pages download the Clerk SDK', async ({ page }) => {
  for (const path of ['/', '/about', '/booking', '/contact', '/gallery', '/pricing']) {
    expect(await loadsClerk(page, path), `${path} should not download Clerk`).toBe(false)
  }

  // Proves the marker still identifies Clerk.
  expect(await loadsClerk(page, '/sign-in')).toBe(true)
})
