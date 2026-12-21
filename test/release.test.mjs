import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from './helpers.mjs';

const packageJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

test('package.json has no runtime dependencies (NFR-007)', () => {
  assert.equal(packageJson.dependencies, undefined);
  assert.equal(packageJson.optionalDependencies, undefined);
  assert.equal(packageJson.peerDependencies, undefined);
});

test('the version is valid SemVer', () => {
  assert.match(packageJson.version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/);
});

test('CHANGELOG.md has a section for the current version and states the SemVer policy', () => {
  const changelog = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  assert.ok(changelog.includes(`## [${packageJson.version}]`), `no section for ${packageJson.version}`);
  assert.match(changelog, /Semantic Versioning/);
});

test('the npm package ships CHANGELOG.md', () => {
  assert.ok(packageJson.files.includes('CHANGELOG.md'));
});
