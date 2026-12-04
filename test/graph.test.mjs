import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importTargets } from '../graph.mjs';

test('JavaScript relative import resolves to the known file', () => {
  assert.deepEqual(importTargets('src/a.js', "import b from './b.js'", new Set(['src/b.js'])), ['src/b.js']);
});

test('Python package import resolves to module and package init', () => {
  const known = new Set(['pkg/util.py', 'pkg/__init__.py', 'x.py']);
  assert.deepEqual(importTargets('pkg/a.py', 'from pkg import x\nimport pkg.util', known), ['pkg/__init__.py', 'pkg/util.py']);
});

test('Go import resolves by path suffix', () => {
  const known = new Set(['internal/util/util.go']);
  assert.deepEqual(importTargets('cmd/main.go', 'import "example.com/app/internal/util"', known), ['internal/util/util.go']);
});
