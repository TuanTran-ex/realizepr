import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from './helpers.mjs';

const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const workflowFiles = [
  ...fs.readdirSync(path.join(repoRoot, '.github', 'workflows')).map((name) => `.github/workflows/${name}`),
  ...fs.readdirSync(path.join(repoRoot, 'ci', 'templates')).map((name) => `ci/templates/${name}`),
];

test('package.json declares no runtime dependencies', () => {
  assert.equal('dependencies' in JSON.parse(read('package.json')), false);
});

test('every action in workflows and templates is pinned to a full commit SHA', () => {
  for (const file of workflowFiles) {
    for (const [, reference] of read(file).matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) {
      assert.match(reference, /@[0-9a-f]{40}$/, `${file}: ${reference}`);
    }
  }
});

test('CI runs the tests on Linux and macOS', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /ubuntu-latest/);
  assert.match(ci, /macos-latest/);
});

test('the release workflow publishes from tags with provenance, after the tests', () => {
  const release = read('.github/workflows/release.yml');
  assert.match(release, /tags:/);
  assert.match(release, /needs: test/);
  assert.match(release, /npm publish --provenance/);
  assert.match(release, /id-token: write/);
});

test('the changelog has an entry for the current version', () => {
  const { version } = JSON.parse(read('package.json'));
  assert.ok(read('CHANGELOG.md').includes(`## [${version}]`));
});
