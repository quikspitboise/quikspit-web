import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { chromium } from '@playwright/test';
import ts from 'typescript';

// Run the actual upload modules in Chromium. Only the network is faked.
const sources = Object.fromEntries(Object.entries({
  '@/lib/cloudinary-upload': '../src/lib/cloudinary-upload.ts',
  '@/lib/content/validation': '../src/lib/content/validation.ts',
  'gallery-requests': '../src/components/admin/gallery/gallery-requests.ts',
}).map(([name, path]) => [name, ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText]));

const setup = `
  const sources = ${JSON.stringify(sources)};
  const cache = {};
  const load = (name) => {
    if (!sources[name]) throw new Error('Unexpected fixture import: ' + name);
    if (!cache[name]) {
      const module = cache[name] = { exports: {} };
      new Function('require', 'exports', 'module', sources[name])(load, module.exports, module);
    }
    return cache[name].exports;
  };
  window.uploads = load('@/lib/cloudinary-upload');
  window.gallery = load('gallery-requests');
  window.photo = (name) => new File([name], name, { type: 'image/jpeg' });
  window.settle = (promise) => promise.then((value) => ({ value }), (error) => ({ error: error.name + ': ' + error.message }));

  // Cloudinary: sends \`steps\` progress events 100 ms apart, then answers, unless told to hang or fail.
  window.sent = [];
  window.cloudinary = () => ({ steps: 1 });
  window.XMLHttpRequest = class {
    upload = {};
    status = 200;
    open() {}
    abort() { this.aborted = true; }
    send(form) {
      const file = form.get('file');
      const { steps, hang, fail } = window.cloudinary(file);
      window.sent.push(file.name);
      const publicId = 'quikspit/gallery/' + window.sent.length;
      const tick = (step) => setTimeout(() => {
        if (this.aborted) return;
        if (step <= steps) {
          this.upload.onprogress?.({ lengthComputable: true, loaded: step, total: steps });
          return tick(step + 1);
        }
        if (hang) return;
        if (fail) return this.onerror();
        this.responseText = JSON.stringify({ public_id: publicId, secure_url: 'https://res.cloudinary.com/c/x.jpg', width: 1, height: 1, format: 'jpg', bytes: 1 });
        this.onload();
      }, 100);
      tick(1);
    }
  };

  // The admin API: \`answerCreate\` decides what the browser hears after a create.
  window.items = [];
  window.answerCreate = (save) => Response.json({ item: save() });
  window.fetch = async (url, init) => {
    if (url.endsWith('/upload-signature')) return Response.json({ cloudName: 'c', apiKey: 'k', signature: 's', params: {} });
    if (init.method === 'GET') return Response.json({ items: window.items });
    const { imageAsset } = JSON.parse(init.body);
    return window.answerCreate(() => {
      const item = { id: String(window.items.length), imagePublicId: imageAsset.publicId };
      window.items.push(item);
      return item;
    });
  };
  window.create = (file) => window.settle(window.gallery.createItem([file], ([imageAsset]) => ({ imageAsset }), () => {}, new AbortController().signal));
`;

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
});
after(async () => { await browser?.close(); });

async function fixture(t) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.addScriptTag({ content: setup });
  return page;
}

test('a slow upload may take longer than the stall limit, but a silent one times out', async (t) => {
  const page = await fixture(t);
  const upload = (plan, abortAfterMs) => page.evaluate(async ([plan, abortAfterMs]) => {
    window.cloudinary = () => plan;
    const controller = new AbortController();
    if (abortAfterMs) setTimeout(() => controller.abort(), abortAfterMs);
    return window.settle(window.uploads.uploadFileToCloudinary(
      window.photo('a.jpg'), { cloudName: 'c', apiKey: 'k', signature: 's', params: {} }, () => {},
      { signal: controller.signal, timeoutMs: 1000 },
    ));
  }, [plan, abortAfterMs]);

  assert.equal((await upload({ steps: 15 })).value?.publicId, 'quikspit/gallery/1');
  assert.equal((await upload({ steps: 2, hang: true })).error, 'TimeoutError: Cloudinary upload timed out.');
  assert.equal((await upload({ steps: 2, hang: true }, 300)).error, 'AbortError: Upload cancelled.');
});

test('a retry sends only the photo that did not arrive', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const files = [window.photo('before.jpg'), window.photo('after.jpg')];
    const upload = () => window.settle(window.gallery.uploadPhotos(files, () => {}, new AbortController().signal));
    window.cloudinary = (file) => ({ steps: 1, fail: file.name === 'after.jpg' });
    const first = await upload();
    window.cloudinary = () => ({ steps: 1 });
    const second = await upload();
    return { first, ids: second.value.map((asset) => asset.publicId), sent: window.sent };
  });
  assert.equal(result.first.error, 'Error: Cloudinary upload failed.');
  assert.deepEqual(result.sent, ['before.jpg', 'after.jpg', 'after.jpg']);
  assert.deepEqual(result.ids, ['quikspit/gallery/1', 'quikspit/gallery/3']);
});

test('an item saved without an answer counts as added', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    window.answerCreate = (save) => { save(); return Response.json({ message: 'Too slow' }, { status: 504 }); };
    return { created: await window.create(window.photo('a.jpg')), items: window.items };
  });
  assert.equal(result.created.value.item.id, '0');
  assert.equal(result.items.length, 1);
});

test('two gallery items never share a photo, even when the first is saved late', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    const file = window.photo('a.jpg');
    let saveLate;
    window.answerCreate = (save) => { saveLate = save; return Response.json({ message: 'Too slow' }, { status: 504 }); };
    const first = await window.create(file);
    saveLate();
    window.answerCreate = (save) => Response.json({ item: save() });
    const second = await window.create(file);
    return { first, second, ids: window.items.map((item) => item.imagePublicId) };
  });
  assert.equal(result.first.error, 'Error: Too slow');
  assert.equal(result.second.value.item.id, '1');
  assert.deepEqual(result.ids, ['quikspit/gallery/1', 'quikspit/gallery/2']);
});
