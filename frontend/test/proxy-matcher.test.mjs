import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { loadModule } from './helpers/load-module.mjs';

const require = createRequire(import.meta.url);
const { unstable_doesMiddlewareMatch: doesProxyMatch } = require('next/experimental/testing/server');
const proxy = loadModule('../src/proxy.ts', {
  '@clerk/nextjs/server': { clerkMiddleware: () => undefined, createRouteMatcher: () => () => false },
  'next/server': require('next/server'),
});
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
