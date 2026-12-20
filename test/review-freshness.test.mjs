// Where the review file's age comes from (a CI sidecar, else git history) and the PR's latest commit time (FR-003),
// plus export refusing a review file of the wrong shape (FR-005).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runHub, makeTempDir, makeTempGitRepo, allowRepoPath } from './helpers.mjs';

function makeProject() {
  const repoDir = makeTempGitRepo();
  const projectDir = makeTempDir('realizepr-fresh-');
  runHub(['init', '--config-only'], { cwd: projectDir });
  allowRepoPath(projectDir, repoDir);
  runHub(['scaffold', 'demo', '1', '--base', 'HEAD~1', '--path', repoDir], { cwd: projectDir });
  return { projectDir, dataDir: path.join(projectDir, '.realizepr', 'data') };
}
const exportPage = (projectDir) => {
  const result = runHub(['export', 'demo', '1', '--out', 'page.html'], { cwd: projectDir });
  assert.equal(result.status, 0, result.stderr);
  return fs.readFileSync(path.join(projectDir, 'page.html'), 'utf8');
};

test('a sidecar older than the PR head commit shows the stale warning; a newer one does not', () => {
  const { projectDir, dataDir } = makeProject();
  fs.writeFileSync(path.join(dataDir, 'demo-1.json.committed'), '2000-01-01T00:00:00Z\n');
  assert.ok(exportPage(projectDir).includes('is newer than this review file ('));
  fs.writeFileSync(path.join(dataDir, 'demo-1.json.committed'), '2999-01-01T00:00:00Z\n');
  const fresh = exportPage(projectDir);
  assert.ok(!fresh.includes('is newer than this review file ('));
});

test('a sidecar that is not a date counts as unknown, so no stale warning', () => {
  const { projectDir, dataDir } = makeProject();
  fs.writeFileSync(path.join(dataDir, 'demo-1.json.committed'), 'not a date');
  assert.ok(!exportPage(projectDir).includes('is newer than this review file ('));
});

test('without a sidecar the review file age comes from git history', () => {
  const { projectDir } = makeProject();
  const git = (env, ...args) => execFileSync('git', ['-C', projectDir, ...args], { env: { ...process.env, ...env }, encoding: 'utf8' });
  git({}, 'init', '-q', '-b', 'main');
  git({}, 'add', '-A');
  git({ GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z', GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com' }, 'commit', '-q', '-m', 'review file');
  assert.ok(exportPage(projectDir).includes('is newer than this review file ('));
});

test('export refuses a review file with a field of the wrong type and names the field', () => {
  const { projectDir, dataDir } = makeProject();
  const file = path.join(dataDir, 'demo-1.json');
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), summary: ['not', 'text'] }));
  const result = runHub(['export', 'demo', '1', '--out', 'page.html'], { cwd: projectDir });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /summary must be a string/);
  assert.ok(!fs.existsSync(path.join(projectDir, 'page.html')));
});
