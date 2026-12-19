import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { listPublishers } from '../ci.mjs';
import { repoRoot, runHub, makeTempDir } from './helpers.mjs';

const version = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;

function initWorkflow(...extraArgs) {
  const projectDir = makeTempDir('realizepr-ci-');
  const result = runHub(['init', '--ci', ...extraArgs], { cwd: projectDir });
  const workflowFile = path.join(projectDir, '.github', 'workflows', 'realizepr.yml');
  return { projectDir, result, workflow: fs.existsSync(workflowFile) ? fs.readFileSync(workflowFile, 'utf8') : null };
}

function assertSafeCommonParts(workflow) {
  assert.ok(workflow.includes('pull_request:'));
  assert.ok(!workflow.includes('pull_request_target'));
  assert.ok(!workflow.includes('paths:'));
  assert.ok(workflow.includes(`npm i -g realizepr@${version}`));
  assert.ok(!workflow.includes('__PACKAGE__') && !workflow.includes('__VERSION__'));
  assert.ok(workflow.includes('realizepr export'));
  assert.ok(workflow.includes('realizepr check'));
  assert.ok(workflow.includes('realizepr ci-comment'));
  assert.ok(workflow.includes("found == 'true'"));
  for (const part of ['ready_for_review', 'realizepr ci-missing', "if: steps.export.outputs.found == 'false'"]) assert.ok(workflow.includes(part), part);
}

test('init --ci installs the artifact workflow by default', () => {
  const { result, workflow } = initWorkflow();
  assert.equal(result.status, 0, result.stderr);
  assertSafeCommonParts(workflow);
  assert.ok(workflow.includes('actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02'));
  assert.ok(workflow.includes('contents: read'));
  assert.ok(workflow.includes('pull-requests: write'));
  assert.ok(!workflow.includes('secrets.'));
});

test('an unknown publisher exits 2 and names the known ones', () => {
  const { result } = initWorkflow('--publisher', 'nope');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown publisher "nope" \(known: artifact/);
});

test('plain init creates no workflow', () => {
  const projectDir = makeTempDir('realizepr-ci-');
  assert.equal(runHub(['init'], { cwd: projectDir }).status, 0);
  assert.ok(!fs.existsSync(path.join(projectDir, '.github')));
});

test('known publishers are listed from the templates', () => {
  assert.deepEqual(listPublishers(repoRoot), ['artifact', 'cloudflare', 'pages']);
});

test('init --ci adds the workflow to an already initialized project without touching its config', () => {
  const projectDir = makeTempDir('realizepr-ci-');
  assert.equal(runHub(['init', '--language', 'vi'], { cwd: projectDir }).status, 0);
  const configFile = path.join(projectDir, 'realizepr.config.json');
  const before = fs.readFileSync(configFile, 'utf8');
  const result = runHub(['init', '--ci'], { cwd: projectDir });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(configFile, 'utf8'), before);
  assert.ok(fs.existsSync(path.join(projectDir, '.github', 'workflows', 'realizepr.yml')));
});

const FORK_GUARD = 'github.event.pull_request.head.repo.full_name == github.repository';

test('the cloudflare publisher deploys a per-PR preview and skips fork PRs', () => {
  const { result, workflow } = initWorkflow('--publisher', 'cloudflare');
  assert.equal(result.status, 0, result.stderr);
  assertSafeCommonParts(workflow);
  for (const part of ['wrangler', 'secrets.CLOUDFLARE_API_TOKEN', 'secrets.CLOUDFLARE_ACCOUNT_ID', 'vars.CLOUDFLARE_PAGES_PROJECT', 'pages.dev', FORK_GUARD, '--branch "pr-${{ github.event.pull_request.number }}"', 'contents: read']) assert.ok(workflow.includes(part), part);
});

test('the pages publisher pushes to gh-pages and skips fork PRs', () => {
  const { result, workflow } = initWorkflow('--publisher', 'pages');
  assert.equal(result.status, 0, result.stderr);
  assertSafeCommonParts(workflow);
  for (const part of ['gh-pages', 'pr-${{ github.event.pull_request.number }}/index.html', 'contents: write', 'github.io', FORK_GUARD]) assert.ok(workflow.includes(part), part);
  assert.ok(!workflow.includes('secrets.'));
});

function publishScript(workflow) {
  const block = workflow.split('- name: Publish to GitHub Pages')[1].split('run: |\n')[1].split('\n      - name:')[0];
  return block.replace(/^ {10}/gm, '').replaceAll('${{ github.event.pull_request.number }}', '12');
}

test('the pages publish script creates gh-pages, then updates it on the next run', () => {
  const { workflow } = initWorkflow('--publisher', 'pages');
  const rootDir = makeTempDir('realizepr-pages-');
  const bash = (script, cwd) => spawnSync('bash', ['-e', '-c', script], { cwd, env: { ...process.env, PR_NUMBER: '12' }, encoding: 'utf8' });
  assert.equal(bash('git init -q --bare remote.git && git clone -q remote.git seed 2>/dev/null && cd seed && git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m init && git push -q origin HEAD:refs/heads/main', rootDir).status, 0);
  for (const run of [1, 2]) {
    const jobDir = path.join(rootDir, `job${run}`);
    fs.mkdirSync(jobDir);
    assert.equal(bash('git clone -q -b main ../remote.git work', jobDir).status, 0);
    const workDir = path.join(jobDir, 'work');
    fs.writeFileSync(path.join(workDir, 'realizepr-page.html'), `<p>run ${run}</p>`);
    const result = bash(publishScript(workflow), workDir);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(bash('git -C remote.git show gh-pages:pr-12/index.html', rootDir).stdout, `<p>run ${run}</p>`);
  }
});
