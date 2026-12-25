import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
// The Next.js server sets this global before loading its own modules.
globalThis.AsyncLocalStorage ??= AsyncLocalStorage;
const { unstable_cache } = require('next/cache');
const { workAsyncStorage } = require('next/dist/server/app-render/work-async-storage.external');
const { workUnitAsyncStorage } = require('next/dist/server/app-render/work-unit-async-storage.external');

const { outputText } = ts.transpileModule(
  readFileSync(new URL('../src/lib/server/cached-backend.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
);

// Runs the real unstable_cache against an in-memory store, because serving the
// old value when a refresh throws is Next.js behaviour this module relies on.
function fixture() {
  const entries = new Map();
  const signals = [];
  const state = { stale: false, respond: async () => Response.json({ price: 1 }) };
  const incrementalCache = {
    generateSimpleCacheKey: async (key) => key,
    get: async (key) => entries.has(key) ? { isStale: state.stale, value: entries.get(key) } : null,
    set: async (key, value) => { entries.set(key, value); },
  };
  const modules = {
    'server-only': {},
    'next/cache': { unstable_cache },
    '../backend-api': { buildBackendApiUrl: (path) => `https://backend.example/api${path}` },
    '../fetch-with-timeout': {
      createTimeoutSignal: () => {
        signals.push(new AbortController());
        return signals.at(-1).signal;
      },
    },
  };
  const exports = {};
  new Function('require', 'exports', 'fetch', outputText)(
    (name) => {
      assert.ok(Object.hasOwn(modules, name), `Unexpected import: ${name}`);
      return modules[name];
    },
    exports,
    (_url, init) => state.respond(init),
  );

  /** One static render of a page that reads the backend. */
  const render = async () => {
    const page = { type: 'prerender-legacy', phase: 'render', revalidate: 300, tags: null };
    const work = { route: '/pricing', incrementalCache };
    const result = await workAsyncStorage.run(work, () => workUnitAsyncStorage.run(page, () =>
      exports.readCachedBackend('/content', {
        revalidate: 300,
        tags: ['site-content'],
        parse: (data) => {
          if (typeof data?.price !== 'number') throw new Error('Invalid payload');
          return data.price;
        },
      }).then((value) => ({ value }), (error) => ({ error }))));
    await Promise.all(Object.values(work.pendingRevalidates ?? {}));
    return { ...result, revalidate: page.revalidate, tags: page.tags };
  };
  return { render, state, signals, assertFallbackAllowed: exports.assertFallbackAllowed };
}

const FAILURES = {
  'connection error': async () => { throw new TypeError('fetch failed'); },
  'server error': async () => new Response('{}', { status: 500 }),
  'truncated body': async () => new Response('{"price":'),
  'invalid payload': async () => Response.json({}),
};

test('a healthy read is cached for the full lifetime', async () => {
  const { render } = fixture();
  assert.deepEqual(await render(), { value: 1, revalidate: 300, tags: ['site-content'] });
});

for (const [name, fail] of Object.entries(FAILURES)) {
  test(`${name}: a failed refresh keeps the last good value and retries the page soon`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { render, state } = fixture();
    const healthy = state.respond;
    await render();

    Object.assign(state, { stale: true, respond: fail });
    const during = await render();
    assert.equal(during.value, 1);
    assert.equal(during.revalidate, 10);

    state.respond = healthy;
    assert.equal((await render()).revalidate, 300);
  });

  test(`${name}: a first read rejects, is not cached, and retries the page soon`, async () => {
    const { render, state } = fixture();
    const healthy = state.respond;
    state.respond = fail;
    const during = await render();
    assert.ok(during.error);
    assert.equal(during.revalidate, 10);

    state.respond = healthy;
    const after = await render();
    assert.equal(after.value, 1);
    assert.equal(after.revalidate, 300);
  });
}

test('refreshing a stale value keeps the timeout signal', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { render, state, signals } = fixture();
  await render();
  Object.assign(state, {
    stale: true,
    respond: ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      setImmediate(() => signals.at(-1).abort());
    }),
  });
  assert.equal((await render()).value, 1);
});

test('only a Vercel production build refuses bundled fallback content', () => {
  const { assertFallbackAllowed } = fixture();
  const keys = ['NEXT_PHASE', 'VERCEL_ENV', 'ALLOW_FALLBACK_BUILD'];
  const saved = keys.map((key) => process.env[key]);
  const check = (...values) => {
    keys.forEach((key, index) => {
      if (values[index] === undefined) delete process.env[key];
      else process.env[key] = values[index];
    });
    assertFallbackAllowed(new Error('down'));
  };
  try {
    assert.throws(() => check('phase-production-build', 'production'), /ALLOW_FALLBACK_BUILD/);
    check('phase-production-build', 'production', 'true');
    check('phase-production-build', 'preview');
    check('phase-production-build');
    check('phase-production-server', 'production');
  } finally {
    keys.forEach((key, index) => {
      if (saved[index] === undefined) delete process.env[key];
      else process.env[key] = saved[index];
    });
  }
});
