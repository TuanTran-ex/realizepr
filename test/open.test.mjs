// `realizepr open <pr>` (FR-025..FR-027): fetch the review file through gh, serve it here, never touch the working tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { binHubPath, makeTempDir, makeLocalProject, makeFakeGh, makeFakeBrowser, waitFor, withServe, httpGet, freePort } from './helpers.mjs';
import { init } from '../src.mjs';
import { runningServer, writeState } from '../server-state.mjs';

const DIFF = 'diff --git a/src/a.js b/src/a.js\nnew file mode 100644\n--- /dev/null\n+++ b/src/a.js\n@@ -0,0 +1 @@\n+export const a = 1;\n';
const META = (number) => ({ number, title: `Add a (${number})`, url: `https://example.test/pr/${number}`, headRefOid: 'abcdef1234567890abcdef1234567890abcdef12', baseRefName: 'main', headRefName: 'feat/a', additions: 1, deletions: 0, state: 'OPEN', commits: [{ committedDate: '2026-01-02T10:00:00Z' }] });
const REVIEW = (extra = {}) => ({ repo: 'acme/widgets', pr: 7, summary: 'Local review of the retry change', decisions: [{ title: 'Adds a', why: 'needed', files: [{ match: 'src/a.js', what: 'adds a' }] }], ...extra });
const fixtures = (extra = {}) => ({
  auth: true, repo: 'acme/widgets',
  prs: {
    7: { meta: META(7), headRepo: 'acme/widgets', files: ['src/a.js', '.realizepr/data/widgets-7.json'], diff: DIFF },
    8: { meta: META(8), headRepo: 'acme/widgets', files: ['src/a.js'], diff: DIFF },
  },
  contents: { '.realizepr/data/widgets-7.json': JSON.stringify(REVIEW()) },
  ...extra,
});

const gitOut = (projectDir, ...args) => execFileSync('git', ['-C', projectDir, ...args], { encoding: 'utf8' }).trim();

function runOpen(projectDir, fake, browser, args = ['7'], extraEnv = {}) {
  return spawnSync(process.execPath, [binHubPath, 'open', ...args], { cwd: projectDir, encoding: 'utf8', timeout: 30000, env: { ...process.env, ...fake.env, REALIZEPR_BROWSER: browser.script, ...extraEnv } });
}

// ---- FR-025 ----

test('KB-1: open from main shows the PR page, leaves the branch alone, and Ctrl+C stops and cleans up', async () => {
  const projectDir = makeLocalProject();
  const branch = gitOut(projectDir, 'rev-parse', '--abbrev-ref', 'HEAD'), head = gitOut(projectDir, 'rev-parse', 'HEAD');
  const fake = makeFakeGh(fixtures()), browser = makeFakeBrowser();
  const child = spawn(process.execPath, [binHubPath, 'open', '7'], { cwd: projectDir, env: { ...process.env, ...fake.env, REALIZEPR_BROWSER: browser.script }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  const exited = new Promise((resolve) => child.on('close', (code) => resolve(code)));
  try {
    await waitFor(() => out.includes('Nhấn Ctrl+C để dừng'));
    const url = out.split('\n').find((line) => line.startsWith('http://127.0.0.1:'));
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/widgets-7\.html$/);
    const port = Number(new URL(url).port);
    const page = await httpGet(port, new URL(url).pathname);
    assert.equal(page.status, 200);
    assert.ok(page.text.includes('Local review of the retry change') && page.text.includes('Add a (7)'));
    assert.deepEqual(browser.opened(), [url], 'the browser is opened at the page');
    assert.equal(gitOut(projectDir, 'rev-parse', '--abbrev-ref', 'HEAD'), branch);
    assert.equal(gitOut(projectDir, 'rev-parse', 'HEAD'), head);
    assert.ok(!fake.calls().some((call) => /checkout|clone|fetch/.test(call)), 'no checkout of the PR branch');
    assert.ok(fs.existsSync(path.join(projectDir, '.realizepr', 'server.json')));
    child.kill('SIGINT');
    assert.equal(await exited, 0);
    assert.ok(!fs.existsSync(path.join(projectDir, '.realizepr', 'server.json')), 'the state file is removed');
    assert.ok(!fs.existsSync(path.join(projectDir, '.realizepr', 'cache', 'opened', 'widgets-7.json')), 'the fetched file is removed');
    await assert.rejects(httpGet(port, '/'), 'the server is gone');
  } finally { child.kill('SIGKILL'); }
});

test('the page is built with the config of the reviewer\'s project, not with the PR\'s files', async () => {
  const projectDir = makeLocalProject({ language: 'vi' });
  const fake = makeFakeGh(fixtures({ prs: { 7: { meta: META(7), headRepo: 'acme/widgets', files: ['src/a.js', '.realizepr/data/widgets-7.json', 'realizepr.config.json'], diff: DIFF } }, contents: { '.realizepr/data/widgets-7.json': JSON.stringify(REVIEW()), 'realizepr.config.json': '{"language":"en"}' } }));
  const child = spawn(process.execPath, [binHubPath, 'open', '7'], { cwd: projectDir, env: { ...process.env, ...fake.env, REALIZEPR_BROWSER: 'none' }, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  try {
    await waitFor(() => out.includes('Nhấn Ctrl+C để dừng'));
    const url = new URL(out.split('\n').find((line) => line.startsWith('http://')));
    assert.match((await httpGet(Number(url.port), url.pathname)).text, /<html lang="vi"/);
    assert.ok(!fake.calls().some((call) => call.includes('realizepr.config.json')), 'the PR config is never fetched');
  } finally { child.kill('SIGINT'); }
});

// ---- FR-026 ----

test('with a server already running, open reuses it, says so, and leaves it running', async () => {
  const projectDir = makeLocalProject();
  const fake = makeFakeGh(fixtures()), browser = makeFakeBrowser();
  await withServe(projectDir, async (port, server) => {
    const result = runOpen(projectDir, fake, browser);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`using the existing server \\(PID ${server.pid}, port ${port}\\): http://127\\.0\\.0\\.1:${port}/widgets-7\\.html`));
    await waitFor(() => browser.opened().length > 0); // the browser starts on its own, a moment after open exits
    assert.deepEqual(browser.opened(), [`http://127.0.0.1:${port}/widgets-7.html`]);
    assert.equal((await httpGet(port, '/widgets-7.html')).status, 200);
    process.kill(server.pid, 0); // still alive: open did not stop a server it does not own
  }, [], fake.env);
});

test('a port taken by another service, or a stale state file, is not reusable', async () => {
  const projectDir = makeLocalProject();
  const config = init(projectDir);
  const other = http.createServer((req, res) => res.end('not realizepr')).listen(0, '127.0.0.1');
  await new Promise((resolve) => other.once('listening', resolve));
  try {
    writeState(config, { pid: process.pid, port: other.address().port, started_at: new Date().toISOString(), last_activity_at: new Date().toISOString() });
    assert.equal(await runningServer(config), null, 'another service on the port');
    const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
    writeState(config, { pid: Number(dead), port: other.address().port, started_at: new Date().toISOString(), last_activity_at: new Date().toISOString() });
    assert.equal(await runningServer(config), null, 'a dead PID');
  } finally { other.close(); }
});

test('a server of another project is not reused', async () => {
  const projectA = makeLocalProject(), projectB = makeLocalProject();
  await withServe(projectB, async (port, server) => {
    const config = init(projectA);
    writeState(config, { pid: server.pid, port, started_at: new Date().toISOString(), last_activity_at: new Date().toISOString() });
    assert.equal(await runningServer(config), null);
  });
});

// ---- FR-027 ----

test('a PR without a review file stops with how to create one and opens nothing', () => {
  const projectDir = makeLocalProject();
  const fake = makeFakeGh(fixtures()), browser = makeFakeBrowser();
  const result = runOpen(projectDir, fake, browser, ['8']);
  assert.equal(result.status, 3);
  assert.match(result.stderr, /PR #8 has no review page yet/);
  assert.match(result.stderr, /realizepr scaffold acme\/widgets 8/);
  assert.deepEqual(browser.opened(), []);
  assert.ok(!fs.existsSync(path.join(projectDir, '.realizepr', 'server.json')), 'no server was started');
});

test('gh not logged in stops with the fix', () => {
  const result = runOpen(makeLocalProject(), makeFakeGh(fixtures({ auth: false })), makeFakeBrowser());
  assert.equal(result.status, 1);
  assert.match(result.stderr, /gh auth login/);
});

test('a PR number that is not in the repo stops with a clear message', () => {
  const browser = makeFakeBrowser();
  const result = runOpen(makeLocalProject(), makeFakeGh(fixtures()), browser, ['99']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PR #99 does not exist in acme\/widgets/);
  assert.deepEqual(browser.opened(), []);
});

test('outside a project that uses realizepr, open stops and says to run init', () => {
  const folder = makeTempDir('realizepr-outside-');
  const result = runOpen(folder, makeFakeGh(fixtures()), makeFakeBrowser());
  assert.equal(result.status, 2);
  assert.match(result.stderr, /not inside a project that uses realizepr/);
  assert.match(result.stderr, /realizepr init/);
});

test('open without a PR number, or with a bad one, prints usage and does not call gh', () => {
  const projectDir = makeLocalProject();
  const fake = makeFakeGh(fixtures());
  assert.match(runOpen(projectDir, fake, makeFakeBrowser(), []).stderr, /usage: realizepr open <pr>/);
  assert.equal(runOpen(projectDir, fake, makeFakeBrowser(), ['abc']).status, 2);
  assert.deepEqual(fake.calls(), []);
});

test('an invalid review file in the PR is reported, not built', () => {
  const projectDir = makeLocalProject();
  const fake = makeFakeGh(fixtures({ contents: { '.realizepr/data/widgets-7.json': JSON.stringify(REVIEW({ summary: ['not', 'text'] })) } }));
  const result = runOpen(projectDir, fake, makeFakeBrowser());
  assert.equal(result.status, 1);
  assert.match(result.stderr, /summary must be a string/);
});

test('the review file of a different PR in the data folder is not taken for this one', () => {
  const projectDir = makeLocalProject();
  const fake = makeFakeGh(fixtures({ contents: { '.realizepr/data/widgets-7.json': JSON.stringify(REVIEW({ pr: 5 })) } }));
  assert.equal(runOpen(projectDir, fake, makeFakeBrowser()).status, 3);
});

test('for a PR from a fork the review file is fetched from the fork, at the PR head commit', async () => {
  const projectDir = makeLocalProject();
  const fx = fixtures();
  fx.prs[7].headRepo = 'someone/widgets-fork';
  const fake = makeFakeGh(fx);
  const child = spawn(process.execPath, [binHubPath, 'open', '7'], { cwd: projectDir, env: { ...process.env, ...fake.env, REALIZEPR_BROWSER: 'none' }, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  try {
    await waitFor(() => out.includes('Nhấn Ctrl+C để dừng'));
    const fetched = fake.calls().find((call) => call.startsWith('api') && call.includes('contents/'));
    assert.match(fetched, /repos\/someone\/widgets-fork\/contents\/\.realizepr\/data\/widgets-7\.json\?ref=abcdef1234567890abcdef1234567890abcdef12/);
  } finally { child.kill('SIGINT'); }
});

test('a file of the same name already in your data folder with other content blocks open instead of hiding the PR page', () => {
  const projectDir = makeLocalProject();
  fs.writeFileSync(path.join(projectDir, '.realizepr', 'data', 'widgets-7.json'), JSON.stringify(REVIEW({ summary: 'my own local notes' })));
  const result = runOpen(projectDir, makeFakeGh(fixtures()), makeFakeBrowser());
  assert.equal(result.status, 1);
  assert.match(result.stderr, /already exists in your data folder with different content/);
  assert.ok(fs.existsSync(path.join(projectDir, '.realizepr', 'data', 'widgets-7.json')), 'your file is untouched');
});

test('a fetched file that was already in the opened folder is not deleted when open stops', async () => {
  const projectDir = makeLocalProject();
  const openedDir = path.join(projectDir, '.realizepr', 'cache', 'opened');
  fs.mkdirSync(openedDir, { recursive: true });
  const kept = path.join(openedDir, 'widgets-7.json');
  fs.writeFileSync(kept, JSON.stringify(REVIEW()));
  const fake = makeFakeGh(fixtures());
  const child = spawn(process.execPath, [binHubPath, 'open', '7'], { cwd: projectDir, env: { ...process.env, ...fake.env, REALIZEPR_BROWSER: 'none' }, stdio: ['ignore', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  const exited = new Promise((resolve) => child.on('close', resolve));
  try {
    await waitFor(() => out.includes('Nhấn Ctrl+C để dừng'));
    child.kill('SIGINT'); await exited;
    assert.ok(fs.existsSync(kept));
  } finally { child.kill('SIGKILL'); }
});

test('on reuse, open waits for the server to build the new page and never hands out an older one', async () => {
  const projectDir = makeLocalProject();
  const fake = makeFakeGh(fixtures());
  const dir = makeTempDir('realizepr-browser-');
  const seen = path.join(dir, 'seen.html');
  const script = path.join(dir, 'browser.sh');
  fs.writeFileSync(script, `#!/bin/sh\n${JSON.stringify(process.execPath)} -e 'fetch(process.argv[1]).then((r) => r.text()).then((t) => require("fs").writeFileSync(process.argv[2], t))' "$1" "${seen}"\n`, { mode: 0o755 });
  await withServe(projectDir, async (port) => {
    const site = path.join(projectDir, '.realizepr', 'site', 'widgets-7.html');
    fs.writeFileSync(site, '<html>STALE PAGE</html>');
    fs.utimesSync(site, new Date('2020-01-01'), new Date('2020-01-01'));
    const result = spawnSync(process.execPath, [binHubPath, 'open', '7'], { cwd: projectDir, encoding: 'utf8', timeout: 30000, env: { ...process.env, ...fake.env, REALIZEPR_BROWSER: script } });
    assert.equal(result.status, 0, result.stderr);
    await waitFor(() => fs.existsSync(seen));
    const html = fs.readFileSync(seen, 'utf8');
    assert.ok(!html.includes('STALE PAGE'), 'the older page was not handed out');
    assert.ok(html.includes('Local review of the retry change'));
  }, [], fake.env);
});
