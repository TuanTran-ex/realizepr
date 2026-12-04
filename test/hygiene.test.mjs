import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, listPublishedFiles, loadPrivatePatterns, makeTempDir } from './helpers.mjs';

// Generic leaks are checked everywhere. Machine, project and host names that are private to one owner
// live in the untracked file .private-patterns (one regular expression per line), so they never ship.
const GENERIC_PATTERN = /\/home\/(?!runner\b)[a-z0-9_-]+\/|[\w.+-]+@gmail\.com/i;
const CONTACT_FILES = new Set(['CODE_OF_CONDUCT.md', 'TRADEMARK.md']); // the owner's chosen public contact

function offendingFiles(pattern, skip) {
  return listPublishedFiles().filter((file) => !file.startsWith('docs/superpowers/') && !skip.has(file) && pattern.test(fs.readFileSync(path.join(repoRoot, file), 'utf8')));
}

test('no home paths or personal addresses in published files', () => {
  assert.deepEqual(offendingFiles(GENERIC_PATTERN, CONTACT_FILES), []);
});

test('no locally listed private identifiers in published files', () => {
  for (const pattern of loadPrivatePatterns()) assert.deepEqual(offendingFiles(pattern, CONTACT_FILES), [], String(pattern));
});

test('private patterns are read from .private-patterns, ignoring blanks and comments', () => {
  const rootDir = makeTempDir();
  assert.deepEqual(loadPrivatePatterns(rootDir), []);
  fs.writeFileSync(path.join(rootDir, '.private-patterns'), '# owner only\nacme-secret\n\n');
  assert.deepEqual(loadPrivatePatterns(rootDir).map((pattern) => pattern.test('the ACME-Secret host')), [true]);
});

test('no review data or personal config is published', () => {
  const offenders = listPublishedFiles().filter((file) => /^(data|cache|site)\//.test(file) || /^(review-hub|realizepr)\.config\.json$/.test(file));
  assert.deepEqual(offenders, []);
});

test('the npm package excludes internal notes, data and personal config', () => {
  const packOutput = execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: repoRoot, encoding: 'utf8' });
  const packedPaths = JSON.parse(packOutput)[0].files.map((entry) => entry.path);
  const offenders = packedPaths.filter((file) => file.startsWith('docs/superpowers/') || /^(data|cache|site|test)\//.test(file) || /^(review-hub|realizepr)\.config\.json$/.test(file));
  assert.deepEqual(offenders, []);
});

test('the npm package ships the workflow templates and the CI guide', () => {
  const packOutput = execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: repoRoot, encoding: 'utf8' });
  const packedPaths = JSON.parse(packOutput)[0].files.map((entry) => entry.path);
  for (const expected of ['ci/templates/artifact.yml', 'ci/templates/cloudflare.yml', 'ci/templates/pages.yml', 'docs/CI.md', 'ci.mjs', 'agent.mjs', 'agent/SKILL.md', 'agent/agents-block.md']) assert.ok(packedPaths.includes(expected), expected);
});
