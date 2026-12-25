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

/** A noisy JPEG in the page, optionally tagged with an EXIF rotation. Its stored top-left corner is red. */
const makeJpeg = `
  window.makeJpeg = async ({ width, height, quality = 1, orientation, type = 'image/jpeg' }) => {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    const noise = context.createImageData(width, height);
    const words = new Uint32Array(noise.data.buffer);
    let seed = 1;
    for (let i = 0; i < words.length; i++) {
      seed = Math.imul(seed, 1664525) + 1013904223;
      words[i] = 0xff000000 | (seed >>> 8);
    }
    context.putImageData(noise, 0, 0);
    context.fillStyle = 'rgb(255, 0, 0)';
    context.fillRect(0, 0, width / 4, height / 4);
    const blob = await canvas.convertToBlob({ type, quality });
    const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
    const parts = orientation ? [blob.slice(0, 2), new Uint8Array(exif), blob.slice(2)] : [blob];
    return new File(parts, 'IMG_1.photo.' + type.slice(6), { type });
  };
`;

test('large photos shrink to the lightbox size with the right side up', async (t) => {
  const page = await fixture(t);
  await page.addScriptTag({ content: makeJpeg });
  const shrink = (options) => page.evaluate(async (options) => {
    const original = await window.makeJpeg(options);
    const file = await window.uploads.shrinkPhoto(original);
    const bitmap = await createImageBitmap(file, { imageOrientation: 'none' });
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const isRed = (x, y) => {
      const [r, g, b] = context.getImageData(Math.floor(x * bitmap.width), Math.floor(y * bitmap.height), 1, 1).data;
      return r > 200 && g < 60 && b < 60;
    };
    const corners = { topLeft: isRed(0.1, 0.1), topRight: isRed(0.9, 0.1), bottomRight: isRed(0.9, 0.9), bottomLeft: isRed(0.1, 0.9) };
    return {
      size: [bitmap.width, bitmap.height],
      red: Object.keys(corners).filter((corner) => corners[corner]).join(),
      smaller: file.size < original.size,
      name: file.name,
      type: file.type,
    };
  }, options);

  const result = { smaller: true, name: 'IMG_1.photo.jpg', type: 'image/jpeg' };
  assert.deepEqual(await shrink({ width: 4800, height: 2400 }), { ...result, size: [3840, 1920], red: 'topLeft' });
  assert.deepEqual(await shrink({ width: 4800, height: 2400, orientation: 6 }), { ...result, size: [1920, 3840], red: 'topRight' });
  // Below the cap: rotated, never enlarged.
  assert.deepEqual(await shrink({ width: 1600, height: 1200, orientation: 1 }), { ...result, size: [1600, 1200], red: 'topLeft' });
  assert.deepEqual(await shrink({ width: 1600, height: 1200, orientation: 3 }), { ...result, size: [1600, 1200], red: 'bottomRight' });
  assert.deepEqual(await shrink({ width: 1600, height: 1200, orientation: 8 }), { ...result, size: [1200, 1600], red: 'bottomLeft' });
});

test('photos that cannot or should not shrink are sent as they are', async (t) => {
  const page = await fixture(t);
  await page.addScriptTag({ content: makeJpeg });
  const kept = await page.evaluate(async () => {
    const same = async (file) => (await window.uploads.shrinkPhoto(file)) === file && file.size;
    const large = await window.makeJpeg({ width: 1600, height: 1200 });
    const withBroken = async (target, name, value) => {
      const original = target[name];
      target[name] = value;
      try { return await same(large); } finally { target[name] = original; }
    };
    return {
      control: !(await same(large)),
      png: await same(await window.makeJpeg({ width: 1600, height: 1200, type: 'image/png' })),
      webp: await same(await window.makeJpeg({ width: 2400, height: 1800, type: 'image/webp' })),
      undecodableHeic: await same(new File([new Uint8Array(2_000_000)], 'a.heic', { type: 'image/heic' })),
      alreadyCompact: await same(await window.makeJpeg({ width: 3200, height: 2400, quality: 0.3 })),
      outOfMemory: await withBroken(window, 'createImageBitmap', () => Promise.reject(new RangeError('Out of memory'))),
      noDecoder: await withBroken(window, 'createImageBitmap', undefined),
      noContext: await withBroken(HTMLCanvasElement.prototype, 'getContext', () => null),
      blankCanvas: await withBroken(CanvasRenderingContext2D.prototype, 'drawImage', () => {}),
      noBlob: await withBroken(HTMLCanvasElement.prototype, 'toBlob', (done) => done(null)),
    };
  });
  for (const [name, result] of Object.entries(kept)) assert.ok(result === true || result > 1024 * 1024, `${name}: ${result}`);
  const small = await page.evaluate(async () => {
    const file = await window.makeJpeg({ width: 600, height: 400 });
    return (await window.uploads.shrinkPhoto(file)) === file && file.size < 1024 * 1024;
  });
  assert.ok(small);
});

test('cancelling does not wait for a photo that is still being shrunk', async (t) => {
  const page = await fixture(t);
  const result = await page.evaluate(async () => {
    window.createImageBitmap = () => new Promise(() => {});
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const file = new File([new Uint8Array(2_000_000)], 'a.jpg', { type: 'image/jpeg' });
    return { ...await window.settle(window.gallery.uploadPhotos([file], () => {}, controller.signal)), sent: window.sent };
  });
  assert.deepEqual(result, { error: 'Error: Upload cancelled.', sent: [] });
});

test('the size limit applies to the shrunk photo, not the original', async (t) => {
  const page = await fixture(t);
  await page.addScriptTag({ content: makeJpeg });
  const result = await page.evaluate(async () => {
    const upload = (file) => window.settle(window.gallery.uploadPhotos([file], () => {}, new AbortController().signal));
    const large = await window.makeJpeg({ width: 3000, height: 2000 });
    const accepted = await upload(large);
    const undecodable = new File([new Uint8Array(window.uploads.MAX_UPLOAD_BYTES + 1)], 'big.heic', { type: 'image/heic' });
    return {
      originalIsOverLimit: large.size > window.uploads.MAX_UPLOAD_BYTES,
      accepted: accepted.value?.length,
      refused: (await upload(undecodable)).error,
      sent: window.sent,
    };
  });
  assert.deepEqual(result, {
    originalIsOverLimit: true,
    accepted: 1,
    refused: 'Error: “big.heic” must be 10 MB or smaller.',
    sent: ['IMG_1.photo.jpg'],
  });
});
