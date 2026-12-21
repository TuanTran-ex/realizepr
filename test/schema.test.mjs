import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { checkSchema, checkReviewFile, validateAgainst, SCHEMA_VERSION } from '../schema.mjs';
import { repoRoot, runHub, makeTempDir, makeTempGitRepo, allowRepoPath } from './helpers.mjs';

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
  runHub(['init', '--config-only'], { cwd: projectDir });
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
  runHub(['init', '--config-only'], { cwd: projectDir });
  allowRepoPath(projectDir, repoDir);
  runHub(['scaffold', 'demo', '1', '--base', 'HEAD~1', '--path', repoDir], { cwd: projectDir });
  const stub = JSON.parse(fs.readFileSync(path.join(projectDir, '.realizepr', 'data', 'demo-1.json'), 'utf8'));
  assert.equal(stub.schemaVersion, 1);
});

// ---- FR-005: validation against schema.json ----

test('the example review file is valid', () => {
  const example = JSON.parse(fs.readFileSync(path.join(repoRoot, 'examples', 'example-pr.json'), 'utf8'));
  assert.equal(checkReviewFile(example, 'example-pr.json'), 1);
});

test('wrong types and missing required fields name the offending field', () => {
  const cases = [
    [{ repo: 'a/b', pr: 1, summary: 5 }, /summary must be a string, not integer/],
    [{ repo: 'a/b', pr: 1, risks: 'x' }, /risks must be an array, not string/],
    [{ repo: 'a/b', pr: 1, decisions: [{ title: 'ok', files: [{ what: 'no match' }] }] }, /decisions\[0\]\.files\[0\] does not match any allowed shape/],
    [{ repo: 'a/b', pr: 1, decisions: [{ title: 3 }] }, /decisions\[0\]\.title must be a string/],
    [{ repo: 'a/b', pr: 1, notes: { 'a.js': 4 } }, /notes\.a\.js must be a string/],
    [{ repo: 'a/b', pr: 1, author: 'robot' }, /author must be one of: human, agent/],
    [{ pr: 1 }, /repo is required/],
  ];
  for (const [data, expected] of cases) assert.throws(() => checkReviewFile(data, 'x.json'), expected);
});

test('check exits non-zero and names the field for a file with a wrong type', () => {
  const projectDir = makeTempDir();
  runHub(['init', '--config-only'], { cwd: projectDir });
  fs.writeFileSync(path.join(projectDir, '.realizepr', 'data', 'demo-1.json'), JSON.stringify({ repo: 'demo', pr: 1, summary: ['not', 'text'] }));
  const result = runHub(['check', 'demo', '1'], { cwd: projectDir });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /demo-1\.json: summary must be a string/);
});

test('the validator ignores unknown properties', () => {
  assert.deepEqual(validateAgainst({ type: 'object', properties: { a: { type: 'string' } } }, { a: 'x', extra: 1 }), []);
});

// ---- NFR-015: schemaVersion older, current, newer, unknown fields ----

test('an unversioned (older) file and a current file are accepted; a newer one is rejected with an upgrade message', () => {
  assert.equal(checkReviewFile({ repo: 'a/b', pr: 1 }, 'old.json'), 1);
  assert.equal(checkReviewFile({ schemaVersion: 1, repo: 'a/b', pr: 1 }, 'cur.json'), 1);
  assert.throws(() => checkReviewFile({ schemaVersion: SCHEMA_VERSION + 1, repo: 'a/b', pr: 1 }, 'new.json'), /new\.json: schemaVersion 2 is newer than supported 1; upgrade realizepr/);
});

test('unknown fields are accepted and kept', () => {
  const data = { schemaVersion: 1, repo: 'a/b', pr: 1, futureField: { deep: [1, 2] }, decisions: [{ title: 't', extra: true }] };
  const before = JSON.stringify(data);
  assert.equal(checkReviewFile(data, 'x.json'), 1);
  assert.equal(JSON.stringify(data), before);
});

test('JSON that is not an object is rejected with a message, not a TypeError', () => {
  for (const bad of [null, [], 'text', 3]) assert.throws(() => checkSchema(bad, 'x.json'), /x\.json: the review file must be a JSON object/);
  const projectDir = makeTempDir();
  runHub(['init', '--config-only'], { cwd: projectDir });
  fs.writeFileSync(path.join(projectDir, '.realizepr', 'data', 'demo-1.json'), 'null');
  const result = runHub(['check', 'demo', '1'], { cwd: projectDir });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stderr, /TypeError|Cannot read properties/);
});
