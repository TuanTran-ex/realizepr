// Regression tests for the findings of the first independent review round.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { loadConfig } from '../config.mjs';
import { onBuilt, runBuiltListeners } from '../plugins.mjs';
import { repoRoot, runHub, makeTempDir, makeTempGitRepo, allowRepoPath } from './helpers.mjs';

function makeProject() {
  const repoDir = makeTempGitRepo();
  const projectDir = makeTempDir('realizepr-r1-');
  runHub(['init', '--config-only'], { cwd: projectDir });
  allowRepoPath(projectDir, repoDir);
  runHub(['scaffold', 'demo', '1', '--base', 'HEAD~1', '--path', repoDir], { cwd: projectDir });
  return { projectDir, repoDir, dataDir: path.join(projectDir, '.realizepr', 'data'), siteDir: path.join(projectDir, '.realizepr', 'site') };
}
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');

test('L1: static pages and the static index never open the live-reload channel', () => {
  const { projectDir, siteDir } = makeProject();
  assert.equal(runHub(['export', 'demo', '1', '--out', 'page.html'], { cwd: projectDir }).status, 0);
  assert.ok(!read(projectDir, 'page.html').includes('new EventSource'));
  runHub(['build', '--static'], { cwd: projectDir });
  assert.ok(!read(siteDir, 'demo-1.html').includes('new EventSource'));
  assert.ok(!read(siteDir, 'index.html').includes('new EventSource'));
});

test('L1: served pages keep live reload', () => {
  const { projectDir, siteDir } = makeProject();
  runHub(['build'], { cwd: projectDir });
  assert.ok(read(siteDir, 'demo-1.html').includes('new EventSource'));
  assert.ok(read(siteDir, 'index.html').includes('new EventSource'));
});

test('L2: the total cap accumulates across files', () => {
  const { projectDir, repoDir } = makeProject();
  for (const name of ['big1.js', 'big2.js']) fs.writeFileSync(path.join(repoDir, name), `// ${'x'.repeat(1500)}\n`);
  execFileSync('git', ['-C', repoDir, 'add', '-A']);
  execFileSync('git', ['-C', repoDir, 'commit', '-q', '-m', 'two big files']);
  const configFile = path.join(projectDir, 'realizepr.config.json');
  fs.writeFileSync(configFile, JSON.stringify({ ...JSON.parse(read(configFile)), static: { embedMaxKbTotal: 2 } }));
  assert.equal(runHub(['export', 'demo', '1', '--out', 'page.html'], { cwd: projectDir }).status, 0);
  const html = read(projectDir, 'page.html');
  assert.equal((html.match(/<table class="full">/g) || []).length, 1);
  assert.equal((html.match(/too large to embed/g) || []).length, 1);
});

test('L2: a partial static config keeps the other default', () => {
  const projectDir = makeTempDir();
  fs.writeFileSync(path.join(projectDir, 'realizepr.config.json'), JSON.stringify({ static: { embedMaxKbTotal: 2 } }));
  assert.deepEqual(loadConfig(projectDir).static, { embedMaxKbPerFile: 200, embedMaxKbTotal: 2 });
});

function writePackage(projectDir, name, exportsField) {
  const packageDir = path.join(projectDir, 'node_modules', name);
  fs.mkdirSync(packageDir, { recursive: true });
  fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name, type: 'module', exports: exportsField }));
  fs.writeFileSync(path.join(packageDir, 'index.mjs'), "import fs from 'node:fs';\nexport function register() { fs.writeFileSync(new URL('./loaded.marker', import.meta.url), 'yes'); }\n");
  return path.join(packageDir, 'loaded.marker');
}

for (const [label, exportsField] of [['plain exports', './index.mjs'], ['import-only exports', { '.': { import: './index.mjs' } }]]) {
  test(`L3: a package plugin installed in the project loads (${label})`, () => {
    const projectDir = makeTempDir();
    const marker = writePackage(projectDir, 'fake-plugin', exportsField);
    fs.writeFileSync(path.join(projectDir, 'realizepr.config.json'), JSON.stringify({ plugins: ['fake-plugin'] }));
    const result = runHub(['help'], { cwd: projectDir });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(fs.existsSync(marker));
  });
}

test('L4: README states no MIT license', () => {
  assert.doesNotMatch(read(repoRoot, 'README.md'), /\bMIT\b/);
});

function runCiComment(extraArgs) {
  const projectDir = makeTempDir();
  const binDir = path.join(projectDir, 'fake-bin');
  fs.mkdirSync(binDir);
  const callLog = path.join(projectDir, 'gh-calls.log');
  fs.writeFileSync(path.join(binDir, 'gh'), `#!/bin/sh\nfor argument in "$@"; do printf '%s\\n' "$argument" >> "${callLog}"; done\n`, { mode: 0o755 });
  const eventFile = path.join(projectDir, 'event.json');
  fs.writeFileSync(eventFile, JSON.stringify({ pull_request: { number: 12 } }));
  const result = runHub(['ci-comment', '--url', 'https://example.test/page', ...extraArgs], { cwd: projectDir, env: { PATH: `${binDir}:${process.env.PATH}`, GITHUB_EVENT_PATH: eventFile, GITHUB_REPOSITORY: 'acme/widgets' } });
  return { result, calls: fs.existsSync(callLog) ? read(callLog) : '' };
}

test('L5: ci-comment takes repo and PR number from the Actions environment', () => {
  const { result, calls } = runCiComment(['--files', '3']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(calls, /repos\/acme\/widgets\/issues\/12\/comments\n/);
  assert.match(calls, /--paginate\n/);
  assert.match(calls, /POST\n/);
  assert.match(calls, /3 files · check passed/);
});

test('L5: ci-comment --check-failed says so', () => {
  assert.match(runCiComment(['--check-failed']).calls, /check failed/);
});

for (const command of ['check', 'export']) {
  test(`L6: ${command} rejects a too-new data file with one clear line`, () => {
    const { projectDir, dataDir } = makeProject();
    const dataFile = path.join(dataDir, 'demo-1.json');
    fs.writeFileSync(dataFile, JSON.stringify({ ...JSON.parse(read(dataFile)), schemaVersion: 99 }));
    const result = runHub([command, 'demo', '1'], { cwd: projectDir });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /schemaVersion 99 is newer than supported 1/);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
  });
}

test('check ignores non-JSON files in the data folder', () => {
  const { projectDir, dataDir } = makeProject();
  fs.writeFileSync(path.join(dataDir, 'aaa.bak'), JSON.stringify({ repo: 'demo', pr: 1, schemaVersion: 99 }));
  const result = runHub(['check', 'demo', '1'], { cwd: projectDir });
  assert.match(result.stdout, /demo-1\.json/);
});

test('UI strings name the realizepr command, not the script path', () => {
  for (const locale of ['en', 'vi']) assert.ok(!read(repoRoot, 'locales', `${locale}.json`).includes('bin/hub'), locale);
});

test('a failing onBuilt listener does not stop the others', () => {
  const ran = [];
  onBuilt(() => { throw new Error('boom'); });
  onBuilt(() => ran.push('second'));
  runBuiltListeners([], { siteDir: '' });
  assert.deepEqual(ran, ['second']);
});

test('the cloudflare deploy uploads only the review page, not a site folder of the repository', () => {
  const projectDir = makeTempDir();
  execFileSync('git', ['init', '-q', projectDir]); // an install needs a git repository
  runHub(['init', '--yes', '--ci', '--publisher', 'cloudflare', '--confirm-public'], { cwd: projectDir });
  const workflow = read(projectDir, '.github', 'workflows', 'realizepr.yml');
  const script = workflow.split('- name: Deploy to Cloudflare Pages')[1].split('run: |\n')[1].split('\n      - name:')[0]
    .replace(/^ {10}/gm, '').replaceAll('${{ vars.CLOUDFLARE_PAGES_PROJECT }}', 'team').replaceAll('${{ github.event.pull_request.number }}', '12');
  const workDir = makeTempDir();
  const binDir = path.join(workDir, 'fake-bin');
  fs.mkdirSync(binDir);
  fs.mkdirSync(path.join(workDir, 'site'));
  fs.writeFileSync(path.join(workDir, 'site', 'private.txt'), 'secret');
  fs.writeFileSync(path.join(workDir, 'realizepr-page.html'), '<p>page</p>');
  fs.writeFileSync(path.join(binDir, 'npx'), `#!/bin/sh\nls -A "$5" > "${workDir}/deployed.log"\n`, { mode: 0o755 });
  const result = spawnSync('bash', ['-e', '-c', script], { cwd: workDir, env: { ...process.env, PATH: `${binDir}:${process.env.PATH}`, RUNNER_TEMP: makeTempDir() }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(workDir, 'deployed.log').trim(), 'index.html');
});
