import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { unstable_doesMiddlewareMatch: doesProxyMatch } = require('next/experimental/testing/server');
const source = readFileSync(new URL('../src/proxy.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const proxy = {};
new Function('require', 'exports', outputText)(
  (name) => name === '@clerk/nextjs/server'
    ? { clerkMiddleware: () => undefined, createRouteMatcher: () => () => false }
    : require(name),
  proxy,
);
const runsOn = (path) => doesProxyMatch({ config: proxy.config, nextConfig: {}, url: `https://site.example${path}` });

test('the proxy guards every admin route and sign-in', () => {
  for (const path of [
    '/admin',
    '/admin/preview/home',
    '/api/admin/content/documents/site',
    '/api/admin/gallery',
    '/api/admin/gallery/1/assets',
    '/api/admin/settings/booking',
    '/sign-in',
    '/sign-in/factor-one',
  ]) assert.equal(runsOn(path), true, path);
});

test('public pages and their prefetches skip the proxy', () => {
  for (const path of ['/', '/about', '/booking', '/contact', '/gallery', '/pricing', '/pricing?_rsc=1', '/api/settings/booking', '/logo.svg']) {
    assert.equal(runsOn(path), false, path);
  }
});
