import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from './helpers.mjs';

const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');

test('license is Apache-2.0', () => {
  const license = read('LICENSE');
  assert.ok(license.includes('Apache License'));
  assert.ok(license.includes('Version 2.0, January 2004'));
  assert.ok(license.includes('TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION'));
  assert.ok(!license.includes('MIT License'));
});

test('NOTICE names the project and a copyright line', () => {
  assert.match(read('NOTICE'), /^RealizePR\nCopyright 2026 .+/);
});

test('package.json declares Apache-2.0 and ships NOTICE', () => {
  const manifest = JSON.parse(read('package.json'));
  assert.equal(manifest.license, 'Apache-2.0');
  assert.ok(manifest.files.includes('NOTICE'));
});
