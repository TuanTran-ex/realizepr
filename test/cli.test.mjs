import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runHub, makeTempDir, makeTempGitRepo, allowRepoPath } from './helpers.mjs';

test('help exits 0 and names the tool', () => {
  const result = runHub(['help'], { cwd: makeTempDir() });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /realizepr/);
});

test('init creates the config and data folders', () => {
  const projectDir = makeTempDir();
  const result = runHub(['init', '--config-only', '--language', 'en'], { cwd: projectDir });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(projectDir, 'realizepr.config.json')));
  assert.ok(fs.existsSync(path.join(projectDir, '.realizepr', 'data')));
});

test('scaffold from a git branch writes a stub, and check on the unfilled stub exits 2', () => {
  const repoDir = makeTempGitRepo();
  const projectDir = makeTempDir();
  runHub(['init', '--config-only'], { cwd: projectDir });
  allowRepoPath(projectDir, repoDir);
  const scaffoldResult = runHub(['scaffold', 'demo', '1', '--base', 'HEAD~1', '--path', repoDir], { cwd: projectDir });
  assert.equal(scaffoldResult.status, 0, scaffoldResult.stderr);
  assert.ok(fs.existsSync(path.join(projectDir, '.realizepr', 'data', 'demo-1.json')));
  const checkResult = runHub(['check', 'demo', '1'], { cwd: projectDir });
  assert.equal(checkResult.status, 2, checkResult.stdout + checkResult.stderr);
});
