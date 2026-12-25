import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { moduleSource, reactSources, requireScript, launchBrowser } from './helpers/browser-fixture.mjs';

const sources = reactSources();
sources['contact-form'] = moduleSource('../src/components/contact-form.tsx');
sources['error-boundary'] = moduleSource('../src/components/error-boundary.tsx');
sources['instagram'] = moduleSource('../src/components/InstagramEmbedWithSkeleton.tsx');
sources['tiktok'] = moduleSource('../src/components/TikTokEmbedWithSkeleton.tsx');
sources['./use-provider-embed'] = moduleSource('../src/components/use-provider-embed.ts');
sources['@/lib/provider-script'] = moduleSource('../src/lib/provider-script.ts');
sources['@/lib/content/fields'] = moduleSource('../src/lib/content/fields.ts');
sources['@/lib/fetch-with-timeout'] = moduleSource('../src/lib/fetch-with-timeout.ts');
sources['@/lib/shrink-photo'] = moduleSource('../src/lib/shrink-photo.ts');
sources['@/components/content/visitor-copy'] = moduleSource('../src/components/content/visitor-copy.ts');
sources['@/lib/backend-api'] = 'exports.buildBackendApiUrl = path => "https://backend.example" + path;';
sources['@/components/content/site-content-context'] = 'exports.useSiteContent = () => ({ business: { phone: "+15550100", phoneDisplay: "555-0100" } });';
sources['./social-embed-card'] = 'exports.SocialEmbedCard = ({ children }) => children;';
sources['next/link'] = `
  const React = require('react');
  exports.__esModule = true;
  exports.default = ({ onClick, ...props }) => React.createElement('a', { ...props, onClick: event => { event.preventDefault(); onClick?.(event); } });
`;
sources['next/navigation'] = `
  const React = require('react');
  exports.usePathname = () => React.useContext(window.Pathname);
`;

const newPage = launchBrowser();

async function fixture(t, setup, scripts = {}) {
  const page = await newPage();
  page.setDefaultTimeout(5000);
  t.after(() => page.close());
  await page.route('**/*', (route) => {
    const body = scripts[route.request().url()];
    return body === undefined ? route.abort() : route.fulfill({ contentType: 'application/javascript', body });
  });
  await page.setContent('<main id="root"></main>');
  await page.addScriptTag({ content: requireScript(sources) + `
    const React = window.testRequire('react');
    const { createRoot } = window.testRequire('react-dom/client');
    const element = React.createElement;
    const root = createRoot(document.getElementById('root'));
    ${setup}
  ` });
  return page;
}

for (const message of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.']) {
  test(`the contact form explains the network failure "${message}"`, async (t) => {
    const page = await fixture(t, `
      window.fetch = async () => { throw new TypeError(${JSON.stringify(message)}); };
      root.render(element(window.testRequire('contact-form').ContactForm));
    `);
    await page.locator('[name=name]').fill('Test');
    await page.locator('[name=email]').fill('test@example.test');
    await page.locator('[name=message]').fill('Hello');
    await page.getByRole('button', { name: 'Send message' }).click();
    await page.getByText('Check your connection and try again, or call 555-0100.').waitFor();
    assert.equal(await page.getByText(message).count(), 0);
  });
}

test('the error screen goes away on navigation, not before', async (t) => {
  const page = await fixture(t, `
    const ErrorBoundary = window.testRequire('error-boundary').default;
    window.Pathname = React.createContext('/');
    window.brokenRenders = 0;
    function Broken() { window.brokenRenders++; throw new Error('broken page'); }
    window.navigate = pathname => root.render(
      element(window.Pathname.Provider, { value: pathname },
        element(ErrorBoundary, null, pathname === '/broken' ? element(Broken) : element('p', null, 'Page ' + pathname))));
    window.navigate('/broken');
  `);
  const error = page.getByRole('alert');
  await error.waitFor();
  const renders = await page.evaluate(() => window.brokenRenders);
  await page.getByRole('link', { name: 'Go to the home page' }).click();
  assert.equal(await page.evaluate(() => window.brokenRenders), renders);

  await page.evaluate(() => window.navigate('/'));
  await page.getByText('Page /').waitFor();
  assert.equal(await error.count(), 0);

  await page.evaluate(() => window.navigate('/broken'));
  await error.waitFor();
  await page.evaluate(() => window.navigate('/pricing'));
  await page.getByText('Page /pricing').waitFor();
});

const embed = (name) => `
  const Embed = window.testRequire('${name}').default;
  window.show = visible => root.render(visible ? element(Embed) : null);
  window.show(true);
`;

test('the Instagram embed is processed on every visit', async (t) => {
  const page = await fixture(t, embed('instagram'), {
    'https://www.instagram.com/embed.js': `window.instgrm = { Embeds: { process() {
      document.querySelectorAll('.instagram-media').forEach(node => { node.dataset.processed = 'true'; });
    } } };`,
  });
  const processed = page.locator('.instagram-media[data-processed]');
  await processed.waitFor({ state: 'attached' });
  await page.evaluate(() => window.show(false));
  await processed.waitFor({ state: 'detached' });
  await page.evaluate(() => window.show(true));
  await processed.waitFor({ state: 'attached' });
});

test('an Instagram failure after it replaced the blockquote shows the fallback', async (t) => {
  const page = await fixture(t, embed('instagram'), {
    'https://www.instagram.com/embed.js': `
      document.querySelector('.instagram-media').replaceWith(document.createElement('iframe'));
      window.instgrm = { Embeds: { process() { throw new Error('failed'); } } };`,
  });
  await page.getByText('Instagram is unavailable right now.').waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
});

test('the TikTok embed is processed on every visit', async (t) => {
  const page = await fixture(t, embed('tiktok'), {
    'https://www.tiktok.com/embed.js': `document.querySelectorAll('.tiktok-embed').forEach(node => { node.dataset.processed = 'true'; });`,
  });
  const processed = page.locator('.tiktok-embed[data-processed]');
  await processed.waitFor({ state: 'attached' });
  await page.evaluate(() => window.show(false));
  await processed.waitFor({ state: 'detached' });
  await page.evaluate(() => window.show(true));
  await processed.waitFor({ state: 'attached' });
  assert.equal(await page.locator('script[data-quikspit-tiktok-embed]').count(), 1);
});

test('every icon in the web app manifest exists at its stated size', () => {
  const file = (path) => readFileSync(new URL(`../public${path}`, import.meta.url));
  const manifest = JSON.parse(file('/manifest.json'));
  for (const { src, sizes } of [...manifest.icons, ...manifest.shortcuts.flatMap((shortcut) => shortcut.icons)]) {
    const png = file(src);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes, src);
  }
});
