import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, listPublishedFiles, runHub, makeTempDir } from './helpers.mjs';

test('package is named realizepr and exposes the realizepr command', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.name, 'realizepr');
  assert.equal(manifest.bin.realizepr, 'bin/hub');
  assert.equal(manifest.bin.prbrief, undefined);
  assert.equal(manifest.bin['review-hub'], undefined);
});

test('no published file mentions the old name except the allowed spots', () => {
  // the CI templates read the legacy config name (review-hub.config.json) from the base branch, like config.mjs does
  const allowed = new Set(['config.mjs', 'src.mjs', 'docs/ADOPTING.md', 'docs/vi/ADOPTING.md', '.gitignore', 'ci/templates/artifact.yml', 'ci/templates/cloudflare.yml', 'ci/templates/pages.yml']);
  const skipped = new Set(['test/rename.test.mjs', 'test/hygiene.test.mjs', 'test/init-agent.test.mjs', 'test/init-ci.test.mjs']);
  const offenders = listPublishedFiles().filter((file) => {
    if (file.startsWith('docs/superpowers/') || skipped.has(file)) return false;
    const text = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    return /prbrief/i.test(text) || (/review-hub/i.test(text) && !allowed.has(file));
  });
  assert.deepEqual(offenders, []);
});

test('help prints the new command name', () => {
  const result = runHub(['help'], { cwd: makeTempDir() });
  assert.match(result.stdout, /RealizePR/);
  assert.match(result.stdout, /Usage: realizepr/);
  assert.doesNotMatch(result.stdout, /review-hub|prbrief/i);
});

test('init creates realizepr.config.json and .realizepr/data', () => {
  const projectDir = makeTempDir();
  assert.equal(runHub(['init', '--config-only'], { cwd: projectDir }).status, 0);
  assert.ok(fs.existsSync(path.join(projectDir, 'realizepr.config.json')));
  assert.ok(fs.existsSync(path.join(projectDir, '.realizepr', 'data')));
});

test('a legacy review-hub.config.json is still found when no realizepr.config.json exists', () => {
  const projectDir = makeTempDir();
  fs.writeFileSync(path.join(projectDir, 'review-hub.config.json'), JSON.stringify({ language: 'vi' }));
  assert.match(runHub(['doctor'], { cwd: projectDir }).stdout, /info language: vi/);
});

test('realizepr.config.json wins over the legacy file in the same folder', () => {
  const projectDir = makeTempDir();
  fs.writeFileSync(path.join(projectDir, 'review-hub.config.json'), JSON.stringify({ language: 'vi' }));
  fs.writeFileSync(path.join(projectDir, 'realizepr.config.json'), JSON.stringify({ language: 'en' }));
  assert.match(runHub(['doctor'], { cwd: projectDir }).stdout, /info language: en/);
});
