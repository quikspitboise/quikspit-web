import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { after, before } from 'node:test';
import { chromium } from '@playwright/test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const testRoot = new URL('../', import.meta.url);

export const packageSource = (name, file, from = require) => readFileSync(join(dirname(from.resolve(name)), file), 'utf8');

export const reactSources = () => ({
  react: packageSource('react', 'cjs/react.development.js'),
  'react/jsx-runtime': packageSource('react', 'cjs/react-jsx-runtime.development.js'),
  'react-dom': packageSource('react-dom', 'cjs/react-dom.development.js'),
  'react-dom/client': packageSource('react-dom', 'cjs/react-dom-client.development.js'),
  scheduler: packageSource('scheduler', 'cjs/scheduler.development.js', createRequire(require.resolve('react-dom/client'))),
});

/** Transpiles a TypeScript module. `path` is relative to test/. */
export function moduleSource(path) {
  return ts.transpileModule(readFileSync(new URL(path, testRoot), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
}

/** Page script that defines window.testRequire over the given module sources. */
export const requireScript = (sources) => `
  const sources = ${JSON.stringify(sources)};
  const cache = {};
  window.testRequire = function require(name) {
    if (!sources[name]) throw new Error('Unexpected fixture import: ' + name);
    if (!cache[name]) {
      const module = cache[name] = { exports: {} };
      new Function('require', 'exports', 'module', 'process', sources[name])(require, module.exports, module, { env: { NODE_ENV: 'development' } });
    }
    return cache[name].exports;
  };
`;

/** Runs one Chromium for the calling test file and returns a function that opens pages in it. */
export function launchBrowser() {
  let browser;
  before(async () => {
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  });
  after(async () => { await browser?.close(); });
  return () => browser.newPage();
}
