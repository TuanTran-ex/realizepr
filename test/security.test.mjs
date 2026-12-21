// Regression tests for the findings of the pre-publish security check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { isAllowedHost, isAllowedOrigin } from '../server-guard.mjs';
import { init, fetchPr, renderReview, renderIndex, askAbout } from '../src.mjs';
import { repoRoot, binHubPath, runHub, makeTempDir, makeTempGitRepo, allowRepoPath, acceptChat } from './helpers.mjs';

const dataDirOf = (projectDir) => path.join(projectDir, '.realizepr', 'data');
const writeData = (projectDir, name, data) => fs.writeFileSync(path.join(dataDirOf(projectDir), name), JSON.stringify(data));
const gitData = (overrides) => ({ repo: 'demo', pr: 1, source: 'git', base: 'HEAD~1', head: 'HEAD', decisions: [], ...overrides });

// a project that is itself a git repository with two commits
function makeRepoProject() {
  const projectDir = makeTempGitRepo();
  assert.equal(runHub(['init', '--config-only'], { cwd: projectDir }).status, 0);
  return projectDir;
}

function exportDemo(projectDir) {
  return runHub(['export', 'demo', '1', '--out', 'page.html'], { cwd: projectDir });
}

// a command that leaves a file behind when anything runs it
function makeProbe() {
  const probeDir = makeTempDir('realizepr-probe-');
  const marker = path.join(probeDir, 'ran.marker');
  const script = path.join(probeDir, 'probe.sh');
  fs.writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\ncat "$1"\n`, { mode: 0o755 });
  return { script, marker };
}

function addProbeDriver(gitDir, script) {
  execFileSync('git', ['config', '--file', path.join(gitDir, 'config'), 'diff.probe.textconv', script]);
  fs.mkdirSync(path.join(gitDir, 'info'), { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'info', 'attributes'), '* diff=probe\n');
}

// ---- review data cannot inject markup ----

test('a data file whose pr is not a positive integer is rejected and no page is written', () => {
  const projectDir = makeRepoProject();
  writeData(projectDir, 'demo-1.json', gitData({ pr: '<img src=x onerror=alert(1)>' }));
  const result = runHub(['build'], { cwd: projectDir });
  assert.match(result.stderr, /demo-1\.json: pr must be a positive integer/);
  assert.ok(!fs.existsSync(path.join(projectDir, '.realizepr', 'site', 'demo-1.html')));
  assert.ok(!fs.readFileSync(path.join(projectDir, '.realizepr', 'site', 'index.html'), 'utf8').includes('<img src=x'));
});

test('a numeric string stays a valid pr', () => {
  const projectDir = makeRepoProject();
  writeData(projectDir, 'demo-1.json', gitData({ pr: '1' }));
  const result = exportDemo(projectDir);
  assert.equal(result.status, 0, result.stderr);
});

test('rendering escapes the pr label and never puts a diagram state into the markup unchecked', () => {
  const projectDir = makeRepoProject();
  writeData(projectDir, 'demo-1.json', gitData({}));
  init(projectDir);
  const pullRequest = fetchPr('demo', 1);
  const hostile = gitData({
    pr: '<img src=x>',
    guide: { diagram: { nodes: [{ id: 'a', label: 'A', state: 'x"><script>alert(2)</script>' }, { id: 'b', label: 'B', state: 'new' }], edges: [] } },
  });
  const page = renderReview(hostile, pullRequest);
  const index = renderIndex([{ href: 'demo-1.html', title: 't', repo: 'demo', pr: '<img src=x>', files: 1, add: 1, del: 0, state: 'LOCAL', key: 'k', total: 0 }]);
  for (const html of [page.split('<script>')[0], index.split('<script>')[0]]) assert.ok(!html.includes('<img src=x>'));
  assert.ok(!page.includes('<script>alert(2)</script>'));
  assert.ok(page.includes('class="n ctx"'));
  assert.ok(page.includes('class="n new"'));
});

test('scaffold refuses a number that is not a positive integer and writes nothing', () => {
  const projectDir = makeRepoProject();
  const result = runHub(['scaffold', 'demo', 'abc', '--base', 'HEAD~1'], { cwd: projectDir });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /pr must be a positive integer/);
  assert.deepEqual(fs.readdirSync(dataDirOf(projectDir)), []);
});

// ---- the git source cannot be steered into running commands ----

test('a bare repository hidden among the project files is refused and its commands never run', () => {
  const projectDir = makeRepoProject();
  const { script, marker } = makeProbe();
  const fixture = path.join(projectDir, 'fixtures');
  execFileSync('git', ['clone', '-q', '--bare', makeTempGitRepo(), fixture]);
  addProbeDriver(fixture, script);
  for (const repoPath of ['fixtures', 'fixtures/info']) {
    writeData(projectDir, 'demo-1.json', gitData({ repoPath }));
    const result = exportDemo(projectDir);
    assert.notEqual(result.status, 0, repoPath);
    assert.match(result.stderr, /not a normal git clone/, repoPath);
  }
  assert.equal(fs.existsSync(marker), false);
});

test('a hidden repository that claims not to be bare is refused too', () => {
  const projectDir = makeRepoProject();
  const fixture = path.join(projectDir, 'fixtures');
  execFileSync('git', ['clone', '-q', '--bare', makeTempGitRepo(), fixture]);
  execFileSync('git', ['config', '--file', path.join(fixture, 'config'), 'core.bare', 'false']);
  execFileSync('git', ['config', '--file', path.join(fixture, 'config'), 'core.worktree', '.']);
  writeData(projectDir, 'demo-1.json', gitData({ repoPath: 'fixtures' }));
  const result = exportDemo(projectDir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /not a normal git clone/);
});

test('textconv drivers of the reviewed repository are not run', () => {
  const projectDir = makeRepoProject();
  const { script, marker } = makeProbe();
  addProbeDriver(path.join(projectDir, '.git'), script);
  writeData(projectDir, 'demo-1.json', gitData({}));
  const result = exportDemo(projectDir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(marker), false);
});

test('a repository outside the project is refused until the config allows it, also through a symlink', () => {
  const projectDir = makeRepoProject();
  const outside = makeTempGitRepo();
  fs.symlinkSync(outside, path.join(projectDir, 'link'));
  for (const repoPath of [outside, path.relative(projectDir, outside), 'link']) {
    writeData(projectDir, 'demo-1.json', gitData({ repoPath }));
    const refused = exportDemo(projectDir);
    assert.notEqual(refused.status, 0, repoPath);
    assert.match(refused.stderr, /outside the project.*allowedRepoPaths/, repoPath);
  }
  allowRepoPath(projectDir, outside);
  writeData(projectDir, 'demo-1.json', gitData({ repoPath: outside }));
  const allowed = exportDemo(projectDir);
  assert.equal(allowed.status, 0, allowed.stderr);
});

test('allowing one outside folder does not allow its neighbour with a longer name', () => {
  const projectDir = makeRepoProject();
  const outside = makeTempGitRepo();
  const neighbour = `${outside}-other`;
  fs.cpSync(outside, neighbour, { recursive: true });
  allowRepoPath(projectDir, outside);
  writeData(projectDir, 'demo-1.json', gitData({ repoPath: neighbour }));
  assert.match(exportDemo(projectDir).stderr, /outside the project/);
});

test('a base or head that looks like a git option is refused', () => {
  const projectDir = makeRepoProject();
  for (const field of ['base', 'head']) {
    writeData(projectDir, 'demo-1.json', gitData({ [field]: '--all' }));
    const result = exportDemo(projectDir);
    assert.notEqual(result.status, 0, field);
    assert.match(result.stderr, /must not start with "-"/, field);
  }
});

// ---- the local server ----

test('isAllowedHost accepts local names on the serving port and hosts of allowed origins', () => {
  assert.equal(isAllowedHost('127.0.0.1:4173', 4173, []), true);
  assert.equal(isAllowedHost('LocalHost:4173', 4173, []), true);
  assert.equal(isAllowedHost('localhost:9999', 4173, []), false);
  assert.equal(isAllowedHost('attacker.example:4173', 4173, []), false);
  assert.equal(isAllowedHost(undefined, 4173, []), false);
  assert.equal(isAllowedHost('my-pc.example.ts.net', 4173, ['not a url', 'https://my-pc.example.ts.net']), true);
});

const freePort = () => new Promise((resolve) => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });

const get = (port, requestPath, host) => new Promise((resolve, reject) => {
  const request = http.request({ host: '127.0.0.1', port, path: requestPath, headers: host ? { host } : {} }, (response) => {
    let body = '';
    response.on('data', (chunk) => (body += chunk));
    response.on('end', () => resolve({ status: response.statusCode, type: response.headers['content-type'] || '', body }));
  });
  request.on('error', reject);
  request.end();
});

test('the server answers only local or allowed hosts and survives malformed requests', async () => {
  const projectDir = makeRepoProject();
  const configFile = path.join(projectDir, 'realizepr.config.json');
  fs.writeFileSync(configFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(configFile, 'utf8')), allowedOrigins: ['https://my-pc.example.ts.net'] }));
  writeData(projectDir, 'demo-1.json', gitData({}));
  const port = await freePort();
  const server = spawn(process.execPath, [binHubPath, 'serve', String(port)], { cwd: projectDir, stdio: 'ignore' });
  try {
    for (let attempt = 0; ; attempt++) {
      try { await get(port, '/'); break; }
      catch (error) { if (attempt > 50) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); }
    }
    const fileRequest = '/__file?repo=demo&pr=1&path=a.js';
    for (const requestPath of ['/', '/demo-1.html', fileRequest, '/__reload']) {
      const foreign = await get(port, requestPath, `attacker.example:${port}`);
      assert.equal(foreign.status, 403, requestPath);
      assert.ok(!foreign.body.includes('value'), requestPath);
    }
    assert.equal((await get(port, fileRequest, `localhost:${port}`)).status, 200);
    assert.equal((await get(port, '/demo-1.html', 'my-pc.example.ts.net')).status, 200);
    assert.equal((await get(port, '/%')).status, 400);
    assert.equal((await get(port, '/..')).status, 404);
    const missing = await get(port, '/__file?repo=demo&pr=1&path=%3Cscript%3E');
    assert.equal(missing.status, 500);
    assert.match(missing.type, /^text\/plain/);
    assert.equal((await get(port, '/')).status, 200);
  } finally { server.kill(); }
});

// ---- what users are told ----

test('the security notes say that running in a repository trusts its config, and the package names its source', () => {
  const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');
  for (const part of ['trust', 'chat.command', 'plugins', 'doctor', 'Host', 'allowedRepoPaths']) assert.ok(read('SECURITY.md').includes(part), part);
  assert.match(read('README.md'), /only in repositories you trust/);
  for (const file of [['README.md'], ['docs', 'ADOPTING.md'], ['docs', 'vi', 'README.md'], ['docs', 'vi', 'ADOPTING.md']]) assert.ok(read(...file).includes('allowedRepoPaths'), file.join('/'));
  const manifest = JSON.parse(read('package.json'));
  assert.equal(manifest.repository.url, 'git+https://github.com/TuanTran-ex/realizepr.git');
  assert.equal(manifest.homepage, 'https://github.com/TuanTran-ex/realizepr#readme');
  assert.equal(manifest.bugs.url, 'https://github.com/TuanTran-ex/realizepr/issues');
});

// ---- findings of the independent review ----

async function withServer(projectDir, run) {
  const port = await freePort();
  const server = spawn(process.execPath, [binHubPath, 'serve', String(port)], { cwd: projectDir, stdio: 'ignore' });
  try {
    for (let attempt = 0; ; attempt++) {
      try { await get(port, '/'); break; }
      catch (error) { if (attempt > 50) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); }
    }
    await run(port);
  } finally { server.kill(); }
}

function configure(projectDir, overrides) {
  const configFile = path.join(projectDir, 'realizepr.config.json');
  fs.writeFileSync(configFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(configFile, 'utf8')), ...overrides }));
}

test('a chat command that exits without reading the prompt is reported as an error, not a crash', async () => {
  const projectDir = makeRepoProject();
  configure(projectDir, { chat: { enabled: true, command: '/bin/false', args: [] } });
  acceptChat(projectDir, '/bin/false');
  writeData(projectDir, 'demo-1.json', gitData({}));
  init(projectDir);
  // far larger than any pipe buffer, so writing it to a command that has exited always fails
  await assert.rejects(askAbout({ repo: 'demo', pr: 1, filePath: 'a.js', question: 'x'.repeat(8 * 1024 * 1024) }), /\/bin\/false/);
});

test('a request that throws inside the handler gets a 500 and the server stays up', async () => {
  const projectDir = makeRepoProject();
  await withServer(projectDir, async (port) => {
    assert.equal((await get(port, '/%00')).status, 500);
    assert.equal((await get(port, '/')).status, 200);
  });
});

test('only .json data files make a pull request known to the server', async () => {
  const projectDir = makeRepoProject();
  writeData(projectDir, 'demo-9.json.bak', gitData({ pr: 9 }));
  await withServer(projectDir, async (port) => {
    assert.equal((await get(port, '/__file?repo=demo&pr=9&path=a.js')).status, 403);
    const asked = await fetch(`http://127.0.0.1:${port}/__ask`, { method: 'POST', body: JSON.stringify({ repo: 'demo', pr: 9, path: 'a.js', question: 'why?' }) });
    assert.equal(asked.status, 403);
  });
});

test('the pull request links escape the pr label', () => {
  const projectDir = makeRepoProject();
  writeData(projectDir, 'demo-1.json', gitData({}));
  init(projectDir);
  const pullRequest = fetchPr('demo', 1);
  const linked = { ...pullRequest, meta: { ...pullRequest.meta, url: 'https://example.com/pull/1' } };
  const markup = renderReview(gitData({ pr: '<img src=x>' }), linked).split('<script>')[0];
  assert.equal(markup.split('href="https://example.com/pull/1"').length - 1, 2);
  assert.ok(!markup.includes('<img src=x>'));
});

test('a head that does not name exactly one commit is refused', () => {
  const projectDir = makeRepoProject();
  for (const head of ['HEAD^{tree}', 'HEAD~1..HEAD']) {
    writeData(projectDir, 'demo-1.json', gitData({ head }));
    const result = exportDemo(projectDir);
    assert.notEqual(result.status, 0, head);
    assert.match(result.stderr, /git rev-parse failed/, head);
  }
});

test('external diff programs of the reviewed repository are not run', () => {
  const projectDir = makeRepoProject();
  const { script, marker } = makeProbe();
  execFileSync('git', ['-C', projectDir, 'config', 'diff.external', script]);
  writeData(projectDir, 'demo-1.json', gitData({}));
  const result = exportDemo(projectDir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(marker), false);
});

test('a refused scaffold prints one line, without a stack trace', () => {
  const projectDir = makeRepoProject();
  const result = runHub(['scaffold', 'demo', 'abc', '--base', 'HEAD~1'], { cwd: projectDir });
  assert.equal(result.stderr.trim().split('\n').length, 1, result.stderr);
});

test('configured origins match regardless of letter case or a trailing slash', () => {
  const configured = ['HTTPS://My-PC.example.ts.net/', 'null', 'file:///tmp'];
  assert.equal(isAllowedOrigin('https://my-pc.example.ts.net', 4173, configured), true);
  assert.equal(isAllowedOrigin('https://other.example.ts.net', 4173, configured), false);
  assert.equal(isAllowedOrigin('null', 4173, configured), false);
});

test('a review whose diff is empty builds a page instead of looping for ever', () => {
  const projectDir = makeRepoProject();
  writeData(projectDir, 'demo-1.json', gitData({ base: 'HEAD' }));
  const result = spawnSync(process.execPath, [binHubPath, 'export', 'demo', '1', '--out', 'page.html'], { cwd: projectDir, encoding: 'utf8', timeout: 20000 });
  assert.equal(result.status, 0, result.stderr || 'timed out');
});
