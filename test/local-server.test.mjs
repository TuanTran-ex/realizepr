// The local server: `up`, `status`, `stop`, idle stop (FR-028) and the guard (NFR-009).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runHub, makeLocalProject, freePort, waitFor, httpGet, httpPost, withServe } from './helpers.mjs';
import { isAlive, readState, writeState, runningServer } from '../server-state.mjs';
import { init } from '../src.mjs';

const stateOf = (projectDir) => path.join(projectDir, '.realizepr', 'server.json');
const upIn = async (projectDir, ...extra) => {
  const port = await freePort();
  const result = runHub(['up', String(port), ...extra], { cwd: projectDir });
  return { port, result };
};

// ---- FR-028 ----

test('up says it started, status shows PID, port and project, up again says it is already running, stop stops exactly that server', async () => {
  const projectDir = makeLocalProject();
  const { port, result } = await upIn(projectDir);
  let pid;
  try {
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^started \(PID \d+, port \d+;/);
    await waitFor(() => fs.existsSync(stateOf(projectDir)) && readState(init(projectDir)));
    pid = readState(init(projectDir)).pid;
    await waitFor(async () => { try { return (await httpGet(port, '/')).status === 200; } catch { return false; } });

    const status = runHub(['status'], { cwd: projectDir });
    assert.equal(status.status, 0, status.stderr);
    assert.match(status.stdout, new RegExp(`running: PID ${pid}, port ${port}, project ${projectDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));

    const again = runHub(['up', String(port)], { cwd: projectDir });
    assert.match(again.stdout, new RegExp(`^already running \\(PID ${pid}, port ${port}\\)`));
    assert.equal(readState(init(projectDir)).pid, pid, 'no second server was started');

    const stopped = runHub(['stop'], { cwd: projectDir });
    assert.equal(stopped.status, 0, stopped.stderr);
    assert.match(stopped.stdout, new RegExp(`stopped PID ${pid}`));
    assert.equal(isAlive(pid), false);
    assert.ok(!fs.existsSync(stateOf(projectDir)), 'the state file is gone');
    assert.equal(runHub(['status'], { cwd: projectDir }).status, 1);
    assert.match(runHub(['stop'], { cwd: projectDir }).stderr, /no server of this project is running/);
  } finally { if (pid && isAlive(pid)) process.kill(pid, 'SIGKILL'); }
});

test('stop leaves the server of another project alone', async () => {
  const projectA = makeLocalProject(), projectB = makeLocalProject();
  const { result } = await upIn(projectB);
  assert.equal(result.status, 0, result.stderr);
  await waitFor(() => readState(init(projectB)));
  const pidB = readState(init(projectB)).pid;
  try {
    assert.equal(runHub(['stop'], { cwd: projectA }).status, 1);
    assert.equal(isAlive(pidB), true);
  } finally { runHub(['stop'], { cwd: projectB }); }
});

test('the background server stops itself after the idle time and removes its state file', async () => {
  const projectDir = makeLocalProject({ server: { idleMinutes: 0.02 } });
  const { port, result } = await upIn(projectDir);
  assert.equal(result.status, 0, result.stderr);
  const pid = await waitFor(() => readState(init(projectDir))?.pid);
  try {
    await waitFor(async () => { try { return (await httpGet(port, '/')).status === 200; } catch { return false; } });
    await waitFor(() => !isAlive(pid), { tries: 150 });
    assert.ok(!fs.existsSync(stateOf(projectDir)));
  } finally { if (isAlive(pid)) process.kill(pid, 'SIGKILL'); }
});

test('requests keep the server alive past the idle time, and it stops once they stop', async () => {
  const projectDir = makeLocalProject();
  await withServe(projectDir, async (port, child) => {
    for (let i = 0; i < 8; i++) { await new Promise((resolve) => setTimeout(resolve, 500)); await httpGet(port, '/'); } // 4s, longer than the 3s idle time
    assert.equal(isAlive(child.pid), true, 'busy server stays up');
    assert.ok(Date.now() - Date.parse(readState(init(projectDir)).last_activity_at) < 3000, 'the state file records the last activity');
    await waitFor(() => !isAlive(child.pid), { tries: 100 });
    assert.ok(!fs.existsSync(stateOf(projectDir)));
  }, ['--idle', '0.05']);
});

test('a state file that names a dead process is ignored: status says so and up starts a new server', async () => {
  const projectDir = makeLocalProject();
  const dead = Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
  fs.mkdirSync(path.dirname(stateOf(projectDir)), { recursive: true });
  fs.writeFileSync(stateOf(projectDir), JSON.stringify({ pid: dead, port: 4999, project_root: projectDir, started_at: '2026-01-01T00:00:00Z', last_activity_at: '2026-01-01T00:00:00Z' }));
  const status = runHub(['status'], { cwd: projectDir });
  assert.equal(status.status, 1);
  assert.match(status.stderr, /not running \(the state file names a process that is gone\)/);
  const { result } = await upIn(projectDir);
  assert.match(result.stdout, /^started/);
  await waitFor(() => readState(init(projectDir))?.pid !== dead && readState(init(projectDir)));
  runHub(['stop'], { cwd: projectDir });
});

test('serve refuses to start a second server for the same project', async () => {
  const projectDir = makeLocalProject();
  await withServe(projectDir, async (port, child) => {
    const second = runHub(['serve', String(await freePort())], { cwd: projectDir });
    assert.equal(second.status, 1);
    assert.match(second.stderr, new RegExp(`already running \\(PID ${child.pid}`));
  });
});

// ---- NFR-009 ----

const rawRequest = (port, requestPath, { host, method = 'GET', origin } = {}) => new Promise((resolve, reject) => {
  const request = http.request({ host: '127.0.0.1', port, path: requestPath, method, headers: { ...(host ? { host } : {}), ...(origin ? { origin, 'content-type': 'application/json' } : {}) } }, (res) => { let body = ''; res.on('data', (chunk) => (body += chunk)); res.on('end', () => resolve({ status: res.statusCode, body })); });
  request.on('error', reject); request.end(method === 'POST' ? '{}' : undefined);
});

test('the server answers local hosts only and rejects foreign hosts and origins on every endpoint', async () => {
  const projectDir = makeLocalProject();
  await withServe(projectDir, async (port) => {
    for (const requestPath of ['/', '/__realizepr', '/__chat', '/__reload', '/__file?repo=demo&pr=1&path=a.js']) {
      assert.equal((await rawRequest(port, requestPath, { host: 'evil.example' })).status, 403, `host on ${requestPath}`);
    }
    assert.equal((await rawRequest(port, '/__realizepr', { host: `127.0.0.1:${port}` })).status, 200);
    for (const requestPath of ['/__ask', '/__chat/consent']) {
      assert.equal((await rawRequest(port, requestPath, { method: 'POST', origin: 'http://evil.example' })).status, 403, `origin on ${requestPath}`);
    }
    assert.equal((await rawRequest(port, '/__realizepr', { host: `localhost:${port + 1}` })).status, 403, 'right name, wrong port');
  });
});

test('the server listens on 127.0.0.1 only, not on the other addresses of the machine', async () => {
  const outside = Object.values(os.networkInterfaces()).flat().find((entry) => entry && !entry.internal && entry.family === 'IPv4');
  const projectDir = makeLocalProject();
  await withServe(projectDir, async (port) => {
    const address = await new Promise((resolve) => { const probe = net.connect(port, '127.0.0.1', () => { resolve(probe.remoteAddress); probe.destroy(); }); });
    assert.equal(address, '127.0.0.1');
    if (!outside) return; // a machine with no other address: nothing more to check
    const reachable = await new Promise((resolve) => { const probe = net.connect({ port, host: outside.address, timeout: 1000 }, () => { probe.destroy(); resolve(true); }); probe.on('error', () => resolve(false)); probe.on('timeout', () => { probe.destroy(); resolve(false); }); });
    assert.equal(reachable, false);
  });
});

test('the probe answers with the project and PID so that open can tell a realizepr server from anything else', async () => {
  const projectDir = makeLocalProject();
  await withServe(projectDir, async (port, child) => {
    const body = JSON.parse((await httpGet(port, '/__realizepr')).text);
    assert.deepEqual(body, { realizepr: true, project: fs.realpathSync(projectDir), pid: child.pid, port });
  });
});

// ---- guards that must be caught if removed ----

test('POST /__ask with a known PR and a foreign origin is refused for its origin, before any command runs', async () => {
  const projectDir = makeLocalProject();
  await withServe(projectDir, async (port) => {
    const body = { repo: 'demo', pr: 1, path: 'a.js', question: 'why?', history: [] };
    const foreign = await httpPost(port, '/__ask', body, { origin: 'http://evil.example' });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.body.error, 'invalid origin');
    const consent = await httpPost(port, '/__chat/consent', { decision: 'accepted' }, { origin: 'http://evil.example' });
    assert.equal(consent.body.error, 'invalid origin');
    assert.ok(!fs.existsSync(path.join(projectDir, '.realizepr', 'local.json')), 'nothing was stored');
  });
});

test('a server of this project whose PID differs from the state file is not taken for the recorded one', async () => {
  const projectDir = makeLocalProject();
  await withServe(projectDir, async (port, child) => {
    const config = init(projectDir);
    writeState(config, { pid: process.pid, port, started_at: new Date().toISOString(), last_activity_at: new Date().toISOString() }); // alive, but not the one on that port
    assert.notEqual(child.pid, process.pid);
    assert.equal(await runningServer(config), null);
    writeState(config, { pid: child.pid, port, started_at: new Date().toISOString(), last_activity_at: new Date().toISOString() });
    assert.equal((await runningServer(config)).pid, child.pid);
  });
});

test('polling the probe does not keep an idle server alive', async () => {
  const projectDir = makeLocalProject();
  await withServe(projectDir, async (port, child) => {
    const poll = setInterval(() => { httpGet(port, '/__realizepr').catch(() => {}); }, 300);
    try { await waitFor(() => !isAlive(child.pid), { tries: 100 }); } finally { clearInterval(poll); }
    assert.equal(isAlive(child.pid), false);
  }, ['--idle', '0.05']);
});

test('up reports an error, not "started", when the port is already taken', async () => {
  const projectDir = makeLocalProject();
  const blocker = http.createServer((req, res) => res.end('x')).listen(0, '127.0.0.1');
  await new Promise((resolve) => blocker.once('listening', resolve));
  try {
    const result = runHub(['up', String(blocker.address().port)], { cwd: projectDir });
    assert.equal(result.status, 1);
    assert.doesNotMatch(result.stdout, /started/);
    assert.match(result.stderr, /did not start/);
  } finally { blocker.close(); }
});
