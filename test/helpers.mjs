import { spawn, spawnSync, execFileSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const binHubPath = path.join(repoRoot, 'bin', 'hub');

export function runHub(args, { cwd, env = {}, input }) {
  const result = spawnSync(process.execPath, [binHubPath, ...args], { cwd, env: { ...process.env, ...env }, input, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function makeTempDir(prefix = 'realizepr-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function makeTempGitRepo() {
  const repoDir = makeTempDir('realizepr-repo-');
  const git = (...gitArgs) => execFileSync('git', ['-C', repoDir, ...gitArgs], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test User');
  git('config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(repoDir, 'README.md'), 'hello\n');
  git('add', '-A'); git('commit', '-q', '-m', 'first');
  fs.writeFileSync(path.join(repoDir, 'a.js'), 'const value = 1;\n');
  git('add', '-A'); git('commit', '-q', '-m', 'add a.js');
  return repoDir;
}

// lets a test project review a git clone that lives outside it
export function allowRepoPath(projectDir, repoDir) {
  const configFile = path.join(projectDir, 'realizepr.config.json');
  const settings = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  fs.writeFileSync(configFile, JSON.stringify({ ...settings, allowedRepoPaths: [...(settings.allowedRepoPaths || []), repoDir] }));
}

export function listPublishedFiles(rootDir = repoRoot) {
  const output = execFileSync('git', ['-C', rootDir, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' });
  return output.split('\n').filter(Boolean).filter((file) => fs.existsSync(path.join(rootDir, file)));
}

// Owner-only identifiers that must never be published; the list file is not tracked by git.
export function loadPrivatePatterns(rootDir = repoRoot) {
  const listFile = path.join(rootDir, '.private-patterns');
  if (!fs.existsSync(listFile)) return [];
  return fs.readFileSync(listFile, 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#')).map((line) => new RegExp(line, 'i'));
}

// records, as a person would in the page, that chat with this command was agreed to (.realizepr/local.json)
export function acceptChat(projectDir, command, args = [], provider = 'custom') {
  fs.mkdirSync(path.join(projectDir, '.realizepr'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, '.realizepr', 'local.json'), JSON.stringify({ chat_decision: 'accepted', chat_provider: provider, chat_confirmed_command: JSON.stringify([command, ...args]), chat_confirmed_at: '2026-01-01T00:00:00.000Z' }));
}

// ---- local server helpers (M2) ----

export const freePort = () => new Promise((resolve) => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });

// a project that is a git repository with a review of base...head (no GitHub needed) and an optional config
export function makeLocalProject(config = {}) {
  const projectDir = makeTempGitRepo();
  runHub(['init', '--config-only'], { cwd: projectDir });
  const configFile = path.join(projectDir, 'realizepr.config.json');
  fs.writeFileSync(configFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(configFile, 'utf8')), ...config }));
  fs.writeFileSync(path.join(projectDir, '.realizepr', 'data', 'demo-1.json'), JSON.stringify({ repo: 'demo', pr: 1, source: 'git', base: 'HEAD~1', head: 'HEAD', decisions: [] }));
  return fs.realpathSync(projectDir); // macOS temp folders sit behind a symlink; the server reports the real path
}

export async function waitFor(check, { tries = 100, delay = 100 } = {}) {
  for (let attempt = 0; attempt < tries; attempt++) { const value = await check(); if (value) return value; await new Promise((resolve) => setTimeout(resolve, delay)); }
  throw new Error('condition not reached in time');
}

export const httpGet = async (port, requestPath) => { const response = await fetch(`http://127.0.0.1:${port}${requestPath}`); return { status: response.status, text: await response.text() }; };
export const httpPost = async (port, requestPath, body, headers = {}) => { const response = await fetch(`http://127.0.0.1:${port}${requestPath}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json().catch(() => null) }; };

// runs `realizepr serve` and stops it afterwards
export async function withServe(projectDir, run, extraArgs = [], env = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, [binHubPath, 'serve', String(port), ...extraArgs], { cwd: projectDir, stdio: 'ignore', env: { ...process.env, ...env } });
  try {
    await waitFor(async () => { try { return (await httpGet(port, '/')).status === 200; } catch { return false; } });
    await run(port, child);
  } finally { child.kill(); }
}

// a stand-in for the GitHub CLI: answers from fixtures and logs every call, so tests never reach GitHub
// fixtures: { auth, repo, prs: { "7": { meta, headRepo, files, diff } }, contents: { "<path>": "<text>" } }
export function makeFakeGh(fixtures) {
  const binDir = makeTempDir('realizepr-fakegh-');
  const log = path.join(binDir, 'calls.log');
  fs.writeFileSync(path.join(binDir, 'fixtures.json'), JSON.stringify(fixtures));
  fs.writeFileSync(path.join(binDir, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const dir = ${JSON.stringify(binDir)};
const fx = JSON.parse(fs.readFileSync(dir + '/fixtures.json', 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(dir + '/calls.log', args.join(' ') + '\\n');
const fail = (text) => { process.stderr.write(text + '\\n'); process.exit(1); };
if (args[0] === 'auth') { if (fx.auth === false) fail('You are not logged into any GitHub hosts. Run gh auth login to authenticate.'); process.exit(0); }
if (args[0] === 'repo') { process.stdout.write(fx.repo + '\\n'); process.exit(0); }
if (args[0] === 'pr') {
  const pr = fx.prs[args[2]];
  if (!pr) fail('GraphQL: Could not resolve to a PullRequest with the number of ' + args[2] + '. (repository.pullRequest)');
  if (args[1] === 'diff') { process.stdout.write(pr.diff); process.exit(0); }
  const fields = args[args.indexOf('--json') + 1];
  if (fields.startsWith('headRefOid')) { const [owner, name] = pr.headRepo.split('/'); process.stdout.write(JSON.stringify({ headRefOid: pr.meta.headRefOid, headRepository: { name }, headRepositoryOwner: { login: owner }, files: pr.files.map((file) => ({ path: file })) })); process.exit(0); }
  process.stdout.write(JSON.stringify(pr.meta)); process.exit(0);
}
if (args[0] === 'api') {
  const target = args[args.length - 1].split('?')[0];
  const file = target.replace(/^repos\\/[^/]+\\/[^/]+\\/contents\\//, '');
  if (fx.contents[file] === undefined) fail('gh: Not Found (HTTP 404)');
  process.stdout.write(fx.contents[file]); process.exit(0);
}
fail('fake gh: unsupported call ' + args.join(' '));
`, { mode: 0o755 });
  return { binDir, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []), env: { PATH: `${binDir}${path.delimiter}${process.env.PATH}` } };
}

// a "browser" that records the address it is asked to open
export function makeFakeBrowser() {
  const dir = makeTempDir('realizepr-browser-');
  const log = path.join(dir, 'opened.log');
  const script = path.join(dir, 'browser.sh');
  fs.writeFileSync(script, `#!/bin/sh\necho "$1" >> "${log}"\n`, { mode: 0o755 });
  return { script, opened: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []) };
}
