// Chat on the local page: provider picker (FR-011), consent (FR-012, FR-013), errors (FR-014), static page (FR-015),
// and the local files that must never be committed (NFR-014).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chatGate, providers, recordDecision, ensureLocalIgnored, readLocal, IGNORED_LOCAL } from '../chat.mjs';
import { init, askAbout, chatNotice } from '../src.mjs';
import { repoRoot, listPublishedFiles, runHub, makeTempDir as makePlainDir, makeLocalProject, withServe, httpGet, httpPost, acceptChat } from './helpers.mjs';
// an install needs a git repository (FR-017)
const makeTempDir = (prefix) => { const dir = makePlainDir(prefix); execFileSync('git', ['init', '-q', dir]); return dir; };

// a chat command that records that it ran and answers
function fakeChat(projectDir, body = 'echo "the answer"') {
  const script = path.join(projectDir, '..', `chat-${path.basename(projectDir)}.sh`);
  const marker = `${script}.ran`;
  fs.writeFileSync(script, `#!/bin/sh\ntouch "${marker}"\ncat > /dev/null\n${body}\n`, { mode: 0o755 });
  return { script, marker };
}
const chatProject = (extra = {}, body) => {
  const projectDir = makeLocalProject();
  const chat = fakeChat(projectDir, body);
  const configFile = path.join(projectDir, 'realizepr.config.json');
  fs.writeFileSync(configFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(configFile, 'utf8')), chat: { enabled: true, command: chat.script, args: [], ...extra } }));
  return { projectDir, ...chat };
};
const ask = (port, question = 'why?') => httpPost(port, '/__ask', { repo: 'demo', pr: 1, path: 'a.js', question });

// ---- FR-011: picker ----

test('the picker lists claude and a custom command, the full command and the data that is sent', () => {
  const { projectDir, script } = chatProject();
  const config = init(projectDir);
  assert.deepEqual(providers(config).map((provider) => provider.id), ['claude', 'custom']);
  const notice = chatNotice();
  assert.equal(notice.state, 'needs-consent');
  assert.deepEqual(notice.providers.map((provider) => provider.id), ['claude', 'custom']);
  assert.equal(notice.providers[0].command[0], 'claude');
  assert.ok(notice.providers[0].command.includes('--tools'), 'the full command includes its parameters');
  assert.deepEqual(notice.providers[1].command, [script]);
  assert.deepEqual(notice.data, ['file content', 'diff']);
  assert.equal(notice.turnOff, 'chat.enabled');
});

test('without a custom command only the built-in claude is offered', () => {
  const config = init(makeLocalProject());
  assert.deepEqual(providers(config).map((provider) => provider.id), ['claude']);
});

test('another provider with a CLI works through chat.custom', () => {
  const projectDir = makeLocalProject({ chat: { enabled: true, command: 'claude', custom: { command: 'my-ai', args: ['--fast'] } } });
  const config = init(projectDir);
  assert.deepEqual(providers(config).find((provider) => provider.id === 'custom'), { id: 'custom', command: 'my-ai', args: ['--fast'], builtIn: false });
});

// ---- FR-012 / FR-013: consent ----

test('nothing is sent before consent, a refusal sends nothing, and agreeing once is remembered', async () => {
  const { projectDir, marker } = chatProject();
  await withServe(projectDir, async (port) => {
    const first = await ask(port);
    assert.equal(first.status, 403);
    assert.equal(first.body.code, 'CONSENT');
    assert.ok(!fs.existsSync(marker), 'the command did not run before consent');

    assert.equal((await httpPost(port, '/__chat/consent', { decision: 'declined', provider: 'custom' })).body.state, 'declined');
    assert.equal((await ask(port)).status, 403);
    assert.ok(!fs.existsSync(marker), 'the command did not run after a refusal');

    assert.equal((await httpPost(port, '/__chat/consent', { decision: 'accepted', provider: 'custom' })).body.state, 'ready');
    const answered = await ask(port);
    assert.equal(answered.status, 200);
    assert.equal(answered.body.answer, 'the answer');
    assert.ok(fs.existsSync(marker));
    fs.rmSync(marker);
    assert.equal((await ask(port, 'and again?')).status, 200, 'no new confirmation is asked');
  });
});

test('the consent is stored per person in .realizepr/local.json: decision, provider, command and time only', () => {
  const { projectDir } = chatProject();
  const config = init(projectDir);
  recordDecision(config, { decision: 'accepted', provider: 'custom' });
  const stored = JSON.parse(fs.readFileSync(path.join(projectDir, '.realizepr', 'local.json'), 'utf8'));
  assert.deepEqual(Object.keys(stored).sort(), ['chat_confirmed_at', 'chat_confirmed_command', 'chat_decision', 'chat_provider']);
  assert.equal(stored.chat_decision, 'accepted');
  assert.throws(() => recordDecision(config, { decision: 'maybe' }), /accepted/);
});

test('chat.enabled=false in the repo config wins over a personal agreement and hides the chat box', async () => {
  const { projectDir } = chatProject({ enabled: false });
  acceptChat(projectDir, 'whatever');
  const config = init(projectDir);
  assert.equal(chatGate(config).state, 'disabled');
  await assert.rejects(askAbout({ repo: 'demo', pr: 1, filePath: 'a.js', question: 'x' }), /disabled/);
  await withServe(projectDir, async (port) => {
    assert.ok(!(await httpGet(port, '/demo-1.html')).text.includes('class="askbtn"'));
  });
});

test('a changed chat command asks for confirmation again', async () => {
  const { projectDir, script } = chatProject();
  const config = init(projectDir);
  recordDecision(config, { decision: 'accepted', provider: 'custom' });
  assert.equal(chatGate(init(projectDir)).state, 'ready');
  const configFile = path.join(projectDir, 'realizepr.config.json');
  const settings = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  fs.writeFileSync(configFile, JSON.stringify({ ...settings, chat: { ...settings.chat, command: `${script}-other` } }));
  const gate = chatGate(init(projectDir));
  assert.equal(gate.state, 'needs-consent');
  assert.equal(gate.reason, 'command-changed');
});

test('a foreign origin cannot record consent', async () => {
  const { projectDir } = chatProject();
  await withServe(projectDir, async (port) => {
    const result = await httpPost(port, '/__chat/consent', { decision: 'accepted', provider: 'custom' }, { origin: 'http://evil.example' });
    assert.equal(result.status, 403);
    assert.deepEqual(readLocal(init(projectDir)), {});
  });
});

// ---- FR-014: specific errors ----

test('a missing chat command is explained with how to fix it, and the page still works', async () => {
  const { projectDir } = chatProject({ command: '/no/such/command' });
  acceptChat(projectDir, '/no/such/command');
  await withServe(projectDir, async (port) => {
    const reply = await ask(port);
    assert.equal(reply.status, 500);
    assert.match(reply.body.error, /"\/no\/such\/command" was not found/);
    assert.match(reply.body.error, /chat\.custom|chat\.enabled/);
    assert.equal((await httpGet(port, '/demo-1.html')).status, 200);
  });
});

test('a command that is too slow stops at chat.timeoutSeconds with a clear message', async () => {
  const { projectDir, script } = chatProject({ timeoutSeconds: 1 }, 'sleep 5');
  acceptChat(projectDir, script);
  const started = Date.now();
  await withServe(projectDir, async (port) => {
    const reply = await ask(port);
    assert.match(reply.body.error, /timed out \(1s\)/);
    assert.ok(Date.now() - started < 4500);
    assert.equal((await httpGet(port, '/demo-1.html')).status, 200);
  });
});

test('no configured command gives a specific error and sends nothing', async () => {
  const projectDir = makeLocalProject({ chat: { enabled: true, command: '' } });
  assert.equal(chatGate(init(projectDir)).state, 'not-configured');
  await assert.rejects(askAbout({ repo: 'demo', pr: 1, filePath: 'a.js', question: 'x' }), /no chat command is configured/);
});

test('a command that fails is reported with its exit code', async () => {
  const { projectDir, script } = chatProject({}, 'exit 3');
  acceptChat(projectDir, script);
  init(projectDir);
  await assert.rejects(askAbout({ repo: 'demo', pr: 1, filePath: 'a.js', question: 'x' }), /exited with code 3/);
});

// ---- FR-015: static pages ----

test('a static page built for CI has no chat box and no consent panel', () => {
  const projectDir = makeLocalProject();
  const result = runHub(['export', 'demo', '1', '--out', 'page.html'], { cwd: projectDir });
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(path.join(projectDir, 'page.html'), 'utf8');
  assert.ok(!html.includes('id="drawer"') && !html.includes('id="dconsent"') && !html.includes('class="askbtn"'));
});

test('the local page carries the chat drawer with its consent panel', () => {
  const projectDir = makeLocalProject();
  runHub(['build'], { cwd: projectDir });
  const html = fs.readFileSync(path.join(projectDir, '.realizepr', 'site', 'demo-1.html'), 'utf8');
  assert.ok(html.includes('id="dconsent"') && html.includes('id="drawer"'));
});

// ---- NFR-014: local files are never committed, no key is stored ----

test('init lists the local files in .realizepr/.gitignore, also in an older project', () => {
  const projectDir = makeTempDir('realizepr-ignore-');
  assert.equal(runHub(['init', '--config-only'], { cwd: projectDir }).status, 0);
  const file = path.join(projectDir, '.realizepr', '.gitignore');
  for (const line of IGNORED_LOCAL) assert.ok(fs.readFileSync(file, 'utf8').split('\n').includes(line), line);
  fs.writeFileSync(file, 'site/\ncache/\n');
  assert.equal(runHub(['init', '--yes', '--ci'], { cwd: projectDir }).status, 0);
  for (const line of IGNORED_LOCAL) assert.ok(fs.readFileSync(file, 'utf8').split('\n').includes(line), `older project: ${line}`);
  assert.deepEqual(ensureLocalIgnored({ projectRoot: projectDir }), [], 'running it again adds nothing');
});

test('git ignores local.json, the cache and server.json once they exist', () => {
  const projectDir = makeLocalProject();
  const config = init(projectDir);
  recordDecision(config, { decision: 'accepted', provider: 'claude' });
  fs.writeFileSync(path.join(projectDir, '.realizepr', 'server.json'), '{}');
  fs.mkdirSync(path.join(projectDir, '.realizepr', 'cache'), { recursive: true });
  fs.writeFileSync(path.join(projectDir, '.realizepr', 'cache', 'x.diff'), 'x');
  const ignored = execFileSync('git', ['-C', projectDir, 'check-ignore', '.realizepr/local.json', '.realizepr/server.json', '.realizepr/cache/x.diff'], { encoding: 'utf8' }).trim().split('\n');
  assert.equal(ignored.length, 3);
});

test('writing the consent creates the ignore rules first, even when init was never run', () => {
  const projectDir = makeTempDir('realizepr-noinit-');
  fs.writeFileSync(path.join(projectDir, 'realizepr.config.json'), '{}');
  const config = init(projectDir);
  recordDecision(config, { decision: 'declined' });
  assert.match(fs.readFileSync(path.join(projectDir, '.realizepr', '.gitignore'), 'utf8'), /local\.json/);
});

test('no API key or token is stored or accepted by the chat code', () => {
  const source = fs.readFileSync(new URL('../chat.mjs', import.meta.url), 'utf8');
  assert.ok(!/api[_-]?key|token|secret|password/i.test(source.replace(/\/\/.*$/gm, '')), 'chat.mjs handles no credentials');
  const { projectDir } = chatProject();
  const config = init(projectDir);
  writeAttempt(config);
  assert.deepEqual(Object.keys(readLocal(config)).filter((key) => !key.startsWith('chat_')), [], 'unknown fields such as an API key are dropped');
});
function writeAttempt(config) {
  const target = path.join(config.projectRoot, '.realizepr', 'local.json');
  recordDecision(config, { decision: 'accepted', provider: 'custom' });
  fs.writeFileSync(target, JSON.stringify({ ...JSON.parse(fs.readFileSync(target, 'utf8')), apiKey: 'sk-should-not-stay' }));
  recordDecision(config, { decision: 'accepted', provider: 'custom' });
}

test('no secret is committed anywhere in the published files', () => {
  const pattern = /sk-[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;
  const offenders = listPublishedFiles().filter((file) => pattern.test(fs.readFileSync(path.join(repoRoot, file), 'utf8')));
  assert.deepEqual(offenders, []);
});

test('the built-in claude provider keeps the flags the project set in chat.args', () => {
  const projectDir = makeLocalProject({ chat: { enabled: true, command: 'claude', args: ['-p', '--model', '{model}', '--my-flag'], model: 'haiku' } });
  const claude = providers(init(projectDir)).find((provider) => provider.id === 'claude');
  assert.deepEqual(claude.args, ['-p', '--model', '{model}', '--my-flag']);
});
