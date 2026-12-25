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
