import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runHub, makeTempDir, makeTempGitRepo, allowRepoPath } from './helpers.mjs';

function makeProject() {
  const repoDir = makeTempGitRepo();
  const projectDir = makeTempDir('realizepr-export-');
  runHub(['init', '--config-only'], { cwd: projectDir });
  allowRepoPath(projectDir, repoDir);
  runHub(['scaffold', 'demo', '1', '--base', 'HEAD~1', '--path', repoDir], { cwd: projectDir });
  return projectDir;
}

test('export writes one self-contained static page', () => {
  const projectDir = makeProject();
  const result = runHub(['export', 'demo', '1', '--out', 'page.html'], { cwd: projectDir });
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(path.join(projectDir, 'page.html'), 'utf8');
  assert.ok(html.includes('data-loaded="1"'));
  assert.ok(!html.includes('class="askbtn"'));
});

test('export defaults to <repo-name>-<pr>.html in the current folder', () => {
  const projectDir = makeProject();
  assert.equal(runHub(['export', 'demo', '1'], { cwd: projectDir }).status, 0);
  assert.ok(fs.existsSync(path.join(projectDir, 'demo-1.html')));
});

test('export exits 3 when the PR has no data file', () => {
  const result = runHub(['export', 'demo', '999'], { cwd: makeProject() });
  assert.equal(result.status, 3);
  assert.match(result.stderr, /no data file for demo #999/);
});

test('build --static writes static pages', () => {
  const projectDir = makeProject();
  assert.equal(runHub(['build', '--static'], { cwd: projectDir }).status, 0);
  assert.ok(fs.readFileSync(path.join(projectDir, '.realizepr', 'site', 'demo-1.html'), 'utf8').includes('data-loaded="1"'));
});

test('build without --static keeps the normal page', () => {
  const projectDir = makeProject();
  assert.equal(runHub(['build'], { cwd: projectDir }).status, 0);
  assert.ok(fs.readFileSync(path.join(projectDir, '.realizepr', 'site', 'demo-1.html'), 'utf8').includes('class="askbtn"'));
});

test('check builds only the requested PR, not every data file in the repository', () => {
  const projectDir = makeProject();
  fs.writeFileSync(path.join(projectDir, '.realizepr', 'data', 'other-2.json'), JSON.stringify({ repo: 'other', pr: 2, source: 'does-not-exist' }));
  const result = runHub(['check', 'demo', '1'], { cwd: projectDir });
  assert.doesNotMatch(result.stderr, /other-2\.json/);
});
