import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const testRoot = new URL('../', import.meta.url);

/** Exercise an actual TypeScript module without loading React or Next. `path` is relative to test/. */
export function loadModule(path, modules = {}, globals = {}) {
  const source = readFileSync(new URL(path, testRoot), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, experimentalDecorators: true },
  });
  const exports = {};
  const names = Object.keys(globals);
  new Function('require', 'exports', ...names, outputText)((name) => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected import: ${name}`);
    return modules[name];
  }, exports, ...names.map((name) => globals[name]));
  return exports;
}
