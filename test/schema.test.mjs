import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { checkSchema, SCHEMA_VERSION } from '../schema.mjs';
import { runHub, makeTempDir, makeTempGitRepo, allowRepoPath } from './helpers.mjs';

test('missing schemaVersion is treated as version 1', () => {
  assert.equal(checkSchema({}, 'x.json'), 1);
});

test('schemaVersion 1 is accepted', () => {
  assert.equal(checkSchema({ schemaVersion: 1 }, 'x.json'), 1);
  assert.equal(SCHEMA_VERSION, 1);
});

test('a newer schemaVersion is rejected with an upgrade hint', () => {
  assert.throws(() => checkSchema({ schemaVersion: 2 }, 'x.json'), /x\.json: schemaVersion 2 is newer than supported 1; upgrade realizepr/);
});

test('schemaVersion must be a positive integer', () => {
  for (const bad of [0, '1', 1.5, -1]) {
    assert.throws(() => checkSchema({ schemaVersion: bad }, 'x.json'), /x\.json: schemaVersion must be a positive integer/);
  }
});

test('build reports a too-new file and still builds the others', () => {
  const repoDir = makeTempGitRepo();
  const projectDir = makeTempDir();
  runHub(['init'], { cwd: projectDir });
  allowRepoPath(projectDir, repoDir);
  runHub(['scaffold', 'good', '1', '--base', 'HEAD~1', '--path', repoDir], { cwd: projectDir });
  const dataDir = path.join(projectDir, '.realizepr', 'data');
  fs.writeFileSync(path.join(dataDir, 'future-2.json'), JSON.stringify({ schemaVersion: 99, repo: 'future', pr: 2 }));
  const result = runHub(['build'], { cwd: projectDir });
  assert.match(result.stderr, /future-2\.json: schemaVersion 99 is newer than supported 1/);
  assert.ok(fs.existsSync(path.join(projectDir, '.realizepr', 'site', 'good-1.html')));
});

test('scaffold writes schemaVersion into the stub', () => {
  const repoDir = makeTempGitRepo();
  const projectDir = makeTempDir();
  runHub(['init'], { cwd: projectDir });
  allowRepoPath(projectDir, repoDir);
  runHub(['scaffold', 'demo', '1', '--base', 'HEAD~1', '--path', repoDir], { cwd: projectDir });
  const stub = JSON.parse(fs.readFileSync(path.join(projectDir, '.realizepr', 'data', 'demo-1.json'), 'utf8'));
  assert.equal(stub.schemaVersion, 1);
});
