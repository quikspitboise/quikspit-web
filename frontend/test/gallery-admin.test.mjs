import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { moduleSource, packageSource, reactSources, requireScript, launchBrowser } from './helpers/browser-fixture.mjs';

const require = createRequire(import.meta.url);
const sources = reactSources();
sources['@dnd-kit/core'] = packageSource('@dnd-kit/core', 'core.cjs.development.js');
sources['@dnd-kit/sortable'] = packageSource('@dnd-kit/sortable', 'sortable.cjs.development.js');
sources['@dnd-kit/utilities'] = packageSource('@dnd-kit/utilities', 'utilities.cjs.development.js');
sources['@dnd-kit/accessibility'] = packageSource('@dnd-kit/accessibility', 'accessibility.cjs.development.js', createRequire(require.resolve('@dnd-kit/core')));

// The real gallery admin runs in Chromium. Only the network and CldImage are
// replaced; the stand-in image counts its renders.
sources['gallery-admin'] = moduleSource('../src/components/admin/gallery/gallery-admin.tsx');
sources['./image-picker'] = moduleSource('../src/components/admin/gallery/image-picker.tsx');
sources['./tag-input'] = moduleSource('../src/components/admin/gallery/tag-input.tsx');
sources['./gallery-requests'] = moduleSource('../src/components/admin/gallery/gallery-requests.ts');
sources['../ui'] = moduleSource('../src/components/admin/ui.tsx');
sources['@/lib/cloudinary-upload'] = moduleSource('../src/lib/cloudinary-upload.ts');
sources['@/lib/content/validation'] = moduleSource('../src/lib/content/validation.ts');
sources['next-cloudinary'] = `
  const React = require('react');
  exports.CldImage = ({ src, alt }) => { window.imageRenders++; return React.createElement('img', { alt, 'data-src': src }); };
`;

const script = requireScript(sources) + `
  const React = testRequire('react');
  const items = Array.from({ length: 6 }, (_, index) => ({
    id: 'p' + index, title: 'Photo ' + index, description: '', altText: '', categories: ['showcase'], tags: [],
    assetType: 'single', imageUrl: 'image-' + index, displayOrder: index, isVisible: true, updatedAt: '',
  }));
  let saved = structuredClone(items);
  window.imageRenders = 0;
  window.requests = [];
  window.failNext = false;
  window.fetch = async (url, init) => {
    const path = url.replace('/api/admin/gallery', '');
    const body = init.body ? JSON.parse(init.body) : null;
    window.requests.push({ method: init.method, path, body });
    if (window.failNext) {
      window.failNext = false;
      return Response.json({ message: 'Try again' }, { status: 500 });
    }
    if (path === '/upload-signature') return Response.json({ cloudName: 'c', apiKey: 'k', signature: 's', params: {} });
    if (path === '/reorder') {
      saved = body.ids.map((id, displayOrder) => ({ ...saved.find(item => item.id === id), displayOrder }));
      return Response.json({ items: saved });
    }
    const id = path.split('/')[1];
    if (init.method === 'DELETE') {
      saved = saved.filter(item => item.id !== id);
      return Response.json({ success: true });
    }
    if (path.endsWith('/assets')) saved = saved.map(item => item.id === id ? { ...item, imageUrl: body.imageAsset.publicId } : item);
    else saved = saved.map(item => item.id === id ? { ...item, ...body } : item);
    return Response.json({ item: saved.find(item => item.id === id) });
  };
  window.XMLHttpRequest = class { upload = {}; open() {} abort() {} send() { window.upload = this; } };
  const { AdminFeedbackProvider } = testRequire('../ui');
  const { GalleryAdmin } = testRequire('gallery-admin');
  testRequire('react-dom/client').createRoot(document.getElementById('root'))
    .render(React.createElement(AdminFeedbackProvider, null, React.createElement(GalleryAdmin, { initialItems: items })));
`;

const newPage = launchBrowser();

async function openGallery(t) {
  const page = await newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  await page.setContent('<main id="root"></main>');
  await page.addScriptTag({ content: script });
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Edit Photo 0').waitFor();
  return {
    page,
    button,
    toast: (text) => page.getByRole('status').filter({ hasText: text }).waitFor(),
    lastRequest: () => page.evaluate(() => window.requests.at(-1)),
    /** Image renders caused by an action. */
    renders: async (action) => {
      await page.evaluate(() => { window.imageRenders = 0; });
      await action();
      return page.evaluate(() => window.imageRenders);
    },
  };
}

test('typing, searching, and upload progress do not re-render the photos', async (t) => {
  const { page, button, renders } = await openGallery(t);
  assert.equal(await renders(() => page.getByLabel('Search photos').pressSequentially('photo')), 0);

  await button('Edit Photo 2').click();
  await page.getByLabel('Title').press('End');
  assert.equal(await renders(() => page.getByLabel('Title').pressSequentially(' edited')), 0);

  await page.locator('input[type=file]').setInputFiles({ name: 'car.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('x') });
  await button('Save').click();
  await page.waitForFunction(() => window.upload);
  assert.equal(await renders(async () => {
    for (const loaded of [25, 50, 75]) {
      await page.evaluate((value) => window.upload.upload.onprogress({ lengthComputable: true, loaded: value, total: 100 }), loaded);
      await page.getByText(`Uploading… ${loaded}%`).waitFor();
    }
  }), 0);
  await page.evaluate(() => {
    window.upload.status = 200;
    window.upload.responseText = JSON.stringify({ public_id: 'new-image', secure_url: 'https://example.test/x.jpg', width: 1, height: 1, format: 'jpg', bytes: 1 });
    window.upload.onload();
  });
  await button('Edit Photo 2 edited').waitFor();
  assert.equal(await page.locator('img[data-src="new-image"]').count(), 1);
});

test('cards act on current data after several edits in a row', async (t) => {
  const { page, button, toast, lastRequest } = await openGallery(t);
  const title = page.getByLabel('Title');

  await button('Edit Photo 1').click();
  await title.fill('First');
  await button('Save').click();
  await button('Hide First from the gallery').click();
  await toast('“First” is hidden');
  await button('Edit First (hidden)').click();
  assert.equal(await title.inputValue(), 'First');
  assert.equal(await page.getByRole('switch').getAttribute('aria-checked'), 'false');
  await title.fill('Second');
  await button('Save').click();
  await button('Edit Second (hidden)').waitFor();
  assert.equal((await lastRequest()).body.isVisible, false);

  // A failed change leaves the card usable, and the retry sends the same change.
  await page.evaluate(() => { window.failNext = true; });
  await button('Show Second in the gallery').click();
  await page.getByRole('alert').filter({ hasText: 'Try again' }).waitFor();
  await button('Show Second in the gallery').click();
  await toast('“Second” is now in the public gallery');
  assert.deepEqual(await lastRequest(), { method: 'PATCH', path: '/p1', body: { isVisible: true } });

  await page.getByLabel('Search photos').fill('second');
  assert.equal(await page.getByRole('listitem').count(), 1);
  await page.getByLabel('Search photos').fill('');

  await button('Arrange').click();
  await button('Move Second later').click();
  await button('Save order').click();
  await toast('Gallery order saved');
  assert.deepEqual((await lastRequest()).body.ids, ['p0', 'p2', 'p1', 'p3', 'p4', 'p5']);

  await button('Edit Second').click();
  await button('Delete').click();
  await page.getByRole('dialog', { name: 'Delete “Second”?' }).getByRole('button', { name: 'Delete' }).click();
  await toast('Deleted “Second”');
  assert.deepEqual(await lastRequest(), { method: 'DELETE', path: '/p1', body: null });
  assert.equal(await button('Edit Second').count(), 0);
});

test('closing the editor asks first only when the latest edits are unsaved', async (t) => {
  const { page, button } = await openGallery(t);
  const title = page.getByLabel('Title');
  const discard = page.getByRole('dialog', { name: 'Discard changes?' });

  await button('Edit Photo 3').click();
  await title.press('End');
  await title.pressSequentially(' draft');
  await page.keyboard.press('Escape');
  await discard.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await title.inputValue(), 'Photo 3 draft');
  await page.keyboard.press('Escape');
  await discard.getByRole('button', { name: 'Discard' }).click();

  await button('Edit Photo 3').click();
  assert.equal(await title.inputValue(), 'Photo 3');
  await title.fill('Changed');
  await title.fill('Photo 3');
  await page.keyboard.press('Escape');
  await title.waitFor({ state: 'detached' });
  assert.equal(await discard.count(), 0);
});
