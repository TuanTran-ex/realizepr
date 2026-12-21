import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { listPublishers, detectVisibility, publisherBlockReason } from '../ci.mjs';
import { repoRoot, runHub, makeTempDir as makePlainDir } from './helpers.mjs';
import { execFileSync } from 'node:child_process';
// an install needs a git repository (FR-017)
const makeTempDir = (prefix) => { const dir = makePlainDir(prefix); execFileSync('git', ['init', '-q', dir]); return dir; };

const version = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;

function initWorkflow(...extraArgs) {
  const projectDir = makeTempDir('realizepr-ci-');
  // visibility cannot be determined in tests, so public publishers need the explicit confirmation (FR-023)
  const confirm = extraArgs.some((arg) => arg === 'cloudflare' || arg === 'pages') && !extraArgs.includes('--no-confirm') ? ['--confirm-public'] : [];
  const result = runHub(['init', '--yes', '--ci', ...extraArgs.filter((arg) => arg !== '--no-confirm'), ...confirm], { cwd: projectDir });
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
  assert.equal(runHub(['init', '--config-only'], { cwd: projectDir }).status, 0);
  assert.ok(!fs.existsSync(path.join(projectDir, '.github')));
});

test('known publishers are listed from the templates', () => {
  assert.deepEqual(listPublishers(repoRoot), ['artifact', 'cloudflare', 'pages']);
});

test('init --ci adds the workflow to an already initialized project without touching its config', () => {
  const projectDir = makeTempDir('realizepr-ci-');
  assert.equal(runHub(['init', '--config-only', '--language', 'vi'], { cwd: projectDir }).status, 0);
  const configFile = path.join(projectDir, 'realizepr.config.json');
  const before = fs.readFileSync(configFile, 'utf8');
  const result = runHub(['init', '--yes', '--ci'], { cwd: projectDir });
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

// ---- FR-023: safe default publishing ----

test('a private repo choosing pages or cloudflare without confirmation stops and writes nothing', () => {
  for (const publisher of ['pages', 'cloudflare']) {
    const { result, workflow, projectDir } = initWorkflow('--publisher', publisher, '--no-confirm');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /private/);
    assert.match(result.stderr, /--confirm-public/);
    assert.equal(workflow, null);
    assert.ok(!fs.existsSync(path.join(projectDir, '.github')));
    // nothing else is left behind either: no config and no .realizepr folder
    assert.deepEqual(fs.readdirSync(projectDir).filter((name) => name !== '.git'), [], publisher);
  }
});

test('a public repo choosing pages needs no confirmation flag', () => {
  const projectDir = makeTempDir('realizepr-public-');
  const binDir = makeTempDir('realizepr-fakegh-');
  fs.writeFileSync(path.join(binDir, 'gh'), '#!/bin/sh\necho false\n', { mode: 0o755 });
  const result = runHub(['init', '--yes', '--ci', '--publisher', 'pages'], { cwd: projectDir, env: { PATH: `${binDir}${path.delimiter}${process.env.PATH}` } });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(projectDir, 'realizepr.config.json')));
  assert.ok(fs.existsSync(path.join(projectDir, '.github', 'workflows', 'realizepr.yml')));
  assert.ok(!fs.readFileSync(path.join(projectDir, '.github', 'workflows', 'realizepr.yml'), 'utf8').includes('readable by anyone'), 'no public warning for a public repo');
});

test('a confirmed public publisher writes a warning into the workflow; artifact needs no confirmation', () => {
  const { workflow } = initWorkflow('--publisher', 'pages');
  assert.ok(workflow.includes('::warning::') && workflow.includes('--confirm-public'));
  const artifact = initWorkflow().workflow;
  assert.ok(!artifact.includes('--confirm-public') && !artifact.includes('readable by anyone'), 'artifact has no public-publishing warning');
});

test('visibility: only an explicit "false" from gh means public; failures count as private', () => {
  assert.equal(detectVisibility(() => 'false\n'), 'public');
  assert.equal(detectVisibility(() => 'true\n'), 'private');
  assert.equal(detectVisibility(() => ''), 'private');
  assert.equal(detectVisibility(() => { throw new Error('gh missing'); }), 'private');
});

test('the block applies to cloudflare and pages on private repos only', () => {
  assert.ok(publisherBlockReason({ publisher: 'pages', visibility: 'private', confirmedPublic: false }));
  assert.ok(publisherBlockReason({ publisher: 'cloudflare', visibility: 'private', confirmedPublic: false }));
  assert.equal(publisherBlockReason({ publisher: 'artifact', visibility: 'private', confirmedPublic: false }), null);
  assert.equal(publisherBlockReason({ publisher: 'pages', visibility: 'public', confirmedPublic: false }), null);
  assert.equal(publisherBlockReason({ publisher: 'pages', visibility: 'private', confirmedPublic: true }), null);
});

// ---- NFR-010 / FR-024: config and plugins come from the base branch, the PR is data only ----

function takeScript(workflow) {
  const block = workflow.split('- name: Take the review file from the pull request')[1].split('run: |\n')[1].split('\n      - ')[0];
  return block.replace(/^ {10}/gm, '');
}

test('every template checks out the base branch for config and the PR into a data-only folder', () => {
  for (const publisher of listPublishers(repoRoot)) {
    const { workflow } = initWorkflow('--publisher', publisher);
    const checkouts = workflow.split('actions/checkout@').slice(1);
    assert.equal(checkouts.length, 2, publisher);
    assert.ok(checkouts[0].includes('ref: ${{ github.event.pull_request.base.ref }}'), publisher);
    assert.ok(!checkouts[0].includes('head.sha') && !checkouts[0].includes('path:'), publisher);
    for (const part of ['ref: ${{ github.event.pull_request.head.sha }}', 'path: realizepr-pr', 'persist-credentials: false']) assert.ok(checkouts[1].includes(part), `${publisher}: ${part}`);
    assert.ok(!workflow.includes('realizepr-pr/realizepr.config') && !workflow.includes('realizepr-pr/plugins'), publisher);
  }
});

test('a PR that edits the config or plugins does not change what CI reads', () => {
  for (const publisher of listPublishers(repoRoot)) {
    const { workflow } = initWorkflow('--publisher', publisher);
    const workDir = makeTempDir('realizepr-take-');
    const write = (file, content) => { fs.mkdirSync(path.dirname(path.join(workDir, file)), { recursive: true }); fs.writeFileSync(path.join(workDir, file), content); };
    const baseConfig = JSON.stringify({ dataDir: 'data', plugins: [] });
    write('realizepr.config.json', baseConfig);
    // the PR tries to redirect the data folder, add a plugin and plant files outside the data folder
    write('realizepr-pr/realizepr.config.json', JSON.stringify({ dataDir: 'evil', plugins: ['./evil.mjs'] }));
    write('realizepr-pr/evil.mjs', 'process.exit(1)');
    write('realizepr-pr/evil/x.json', '{}');
    write('realizepr-pr/data/repo-1.json', '{"repo":"o/r","pr":1}');
    write('realizepr-pr/data/notes.txt', 'ignored');
    write('secret.json', '{"secret":true}');
    fs.symlinkSync(path.join(workDir, 'secret.json'), path.join(workDir, 'realizepr-pr', 'data', 'link.json'));
    const result = spawnSync('bash', ['-e', '-c', takeScript(workflow)], { cwd: workDir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(workDir, 'realizepr.config.json'), 'utf8'), baseConfig, publisher);
    // the PR's data file arrives with a commit-time sidecar; nothing else (no .txt, no symlink) does
    assert.deepEqual(fs.readdirSync(path.join(workDir, 'data')).sort(), ['repo-1.json', 'repo-1.json.committed'], publisher);
    assert.ok(!fs.existsSync(path.join(workDir, 'evil')) && !fs.existsSync(path.join(workDir, 'evil.mjs')), publisher);
  }
});

function takeIn(workflow, files, links = {}) {
  const workDir = makeTempDir('realizepr-take-');
  for (const [file, content] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(workDir, file)), { recursive: true }); fs.writeFileSync(path.join(workDir, file), content); }
  for (const [link, target] of Object.entries(links)) { fs.mkdirSync(path.dirname(path.join(workDir, link)), { recursive: true }); fs.symlinkSync(target, path.join(workDir, link)); }
  const result = spawnSync('bash', ['-e', '-c', takeScript(workflow)], { cwd: workDir, encoding: 'utf8' });
  return { workDir, result };
}

test('the legacy review-hub.config.json decides the data folder when it is the only config', () => {
  for (const publisher of listPublishers(repoRoot)) {
    const { workflow } = initWorkflow('--publisher', publisher);
    const { workDir, result } = takeIn(workflow, { 'review-hub.config.json': JSON.stringify({ dataDir: 'legacy' }), 'realizepr-pr/legacy/repo-1.json': '{}', 'realizepr-pr/.realizepr/data/other-1.json': '{}' });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(fs.existsSync(path.join(workDir, 'legacy', 'repo-1.json')), publisher);
    assert.ok(!fs.existsSync(path.join(workDir, '.realizepr', 'data', 'other-1.json')), publisher);
  }
});

test('with dataDir "." the PR cannot replace the base config', () => {
  for (const publisher of listPublishers(repoRoot)) {
    const { workflow } = initWorkflow('--publisher', publisher);
    const baseConfig = JSON.stringify({ dataDir: '.' });
    const { workDir, result } = takeIn(workflow, { 'realizepr.config.json': baseConfig, 'review-hub.config.json': baseConfig, 'realizepr-pr/realizepr.config.json': '{"plugins":["./evil.mjs"]}', 'realizepr-pr/review-hub.config.json': '{"plugins":["./evil.mjs"]}', 'realizepr-pr/repo-1.json': '{}' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.readFileSync(path.join(workDir, 'realizepr.config.json'), 'utf8'), baseConfig, publisher);
    assert.equal(fs.readFileSync(path.join(workDir, 'review-hub.config.json'), 'utf8'), baseConfig, publisher);
    assert.ok(fs.existsSync(path.join(workDir, 'repo-1.json')), publisher);
  }
});

test('a data folder that is a symlink out of the PR checkout is not read', () => {
  for (const publisher of listPublishers(repoRoot)) {
    const { workflow } = initWorkflow('--publisher', publisher);
    const outside = makeTempDir('realizepr-outside-');
    fs.mkdirSync(path.join(outside, 'data'));
    fs.writeFileSync(path.join(outside, 'data', 'secret-1.json'), '{"secret":true}');
    const { workDir, result } = takeIn(workflow, { 'realizepr.config.json': JSON.stringify({ dataDir: '.realizepr/data' }) }, { 'realizepr-pr/.realizepr': outside });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!fs.existsSync(path.join(workDir, '.realizepr', 'data', 'secret-1.json')), publisher);
  }
});

function checkStepScript(workflow) {
  const block = workflow.split('- name: Check the page is complete')[1].split('run: |\n')[1].split('\n      - ')[0];
  return block.replace(/^ {10}/gm, '');
}

test('the CI check step stays green for an incomplete page (exit 2) and red for a broken file (exit 1)', () => {
  for (const publisher of listPublishers(repoRoot)) {
    const { workflow } = initWorkflow('--publisher', publisher);
    const binDir = makeTempDir('realizepr-fake-');
    const run = (code) => {
      fs.writeFileSync(path.join(binDir, 'realizepr'), `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
      return spawnSync('bash', ['-e', '-c', checkStepScript(workflow)], { env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', PR_NUMBER: '1' }, encoding: 'utf8' });
    };
    assert.equal(run(0).status, 0, publisher);
    const incomplete = run(2);
    assert.equal(incomplete.status, 0, publisher);
    assert.match(incomplete.stdout, /::warning::/);
    assert.equal(run(1).status, 1, publisher);
  }
});
