import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HOOK_COMMAND, AGENT_TOOLS, parseAgentList } from '../agent.mjs';
import { runHub, makeTempDir as makePlainDir } from './helpers.mjs';
// an install needs a git repository (FR-017)
const makeTempDir = (prefix) => { const dir = makePlainDir(prefix); execFileSync('git', ['init', '-q', dir]); return dir; };

const CLAUDE_SKILL = '.claude/skills/realizepr-review-page/SKILL.md';
const SHARED_SKILL = '.agents/skills/realizepr-review-page/SKILL.md';
const CLAUDE_SETTINGS = '.claude/settings.json';
const CODEX_HOOKS = '.codex/hooks.json';
const COPILOT_HOOKS = '.github/hooks/realizepr.json';
const ALL_FILES = ['realizepr.config.json', 'AGENTS.md', CLAUDE_SKILL, SHARED_SKILL, CLAUDE_SETTINGS, CODEX_HOOKS, COPILOT_HOOKS];
const CLAUDE_SHAPE = { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: HOOK_COMMAND }] }] } };

const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');
const exists = (dir, file) => fs.existsSync(path.join(dir, file));
function write(dir, file, text) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
}
const newDir = () => makeTempDir('realizepr-multi-');
const init = (projectDir, ...args) => runHub(['init', '--yes', ...args], { cwd: projectDir });

test('the supported tools', () => {
  assert.deepEqual(AGENT_TOOLS, ['claude', 'codex', 'copilot', 'antigravity']);
  assert.deepEqual(parseAgentList(' codex , codex,copilot '), { tools: ['codex', 'copilot'] });
});

test('init --agent equips all four tools and a second run changes nothing', () => {
  const projectDir = newDir();
  const result = init(projectDir, '--agent');
  assert.equal(result.status, 0, result.stderr);
  for (const file of ALL_FILES) assert.ok(exists(projectDir, file), file);
  assert.equal(read(projectDir, SHARED_SKILL), read(projectDir, CLAUDE_SKILL));
  assert.deepEqual(JSON.parse(read(projectDir, CODEX_HOOKS)), CLAUDE_SHAPE);
  assert.deepEqual(JSON.parse(read(projectDir, COPILOT_HOOKS)), { version: 1, hooks: { postToolUse: [{ type: 'command', matcher: 'bash', bash: HOOK_COMMAND, timeoutSec: 30 }] } });
  for (const folder of [CLAUDE_SKILL, SHARED_SKILL]) assert.ok(read(projectDir, 'AGENTS.md').includes(folder), folder);
  assert.match(result.stdout, /\/hooks/);
  assert.match(result.stdout, /Antigravity.*no automatic reminder/i);
  const before = ALL_FILES.map((file) => read(projectDir, file));
  assert.equal(init(projectDir, '--agent').status, 0);
  assert.deepEqual(ALL_FILES.map((file) => read(projectDir, file)), before);
});

test('--agents installs only the chosen tools', () => {
  const antigravity = newDir();
  const result = init(antigravity, '--agents', 'antigravity');
  assert.equal(result.status, 0, result.stderr);
  for (const file of ['realizepr.config.json', 'AGENTS.md', SHARED_SKILL]) assert.ok(exists(antigravity, file), file);
  for (const folder of ['.claude', '.codex', '.github']) assert.ok(!exists(antigravity, folder), folder);
  assert.doesNotMatch(result.stdout, /hooks run on the machine/);
  assert.doesNotMatch(result.stdout, /\/hooks\b.*trust|trust.*\/hooks/i);

  const codex = newDir();
  assert.equal(init(codex, '--agents', ' codex , codex ').status, 0);
  assert.ok(exists(codex, SHARED_SKILL) && exists(codex, CODEX_HOOKS));
  assert.ok(!exists(codex, '.claude') && !exists(codex, '.github'));

  const copilot = init(newDir(), '--agents', 'copilot');
  assert.match(copilot.stdout, /hooks run on the machine/);
  assert.doesNotMatch(copilot.stdout, /Codex:|Antigravity gets/);
});

test('an unknown or empty tool list exits 2 and writes nothing', () => {
  for (const args of [['--agents', 'nope'], ['--agents', ''], ['--agents', ' , '], ['--agents']]) {
    const projectDir = newDir();
    const result = init(projectDir, ...args);
    assert.equal(result.status, 2, args.join(' '));
    for (const name of AGENT_TOOLS) assert.ok(result.stderr.includes(name), name);
    assert.deepEqual(fs.readdirSync(projectDir).filter((name) => name !== '.git'), []);
  }
});

test('adding Codex leaves an existing Claude setup untouched', () => {
  const projectDir = newDir();
  init(projectDir, '--agents', 'claude');
  write(projectDir, CLAUDE_SKILL, 'edited\n');
  const before = [CLAUDE_SKILL, CLAUDE_SETTINGS].map((file) => read(projectDir, file));
  assert.equal(init(projectDir, '--agents', 'codex').status, 0);
  assert.deepEqual([CLAUDE_SKILL, CLAUDE_SETTINGS].map((file) => read(projectDir, file)), before);
});

test('Codex hooks are merged, and a broken file is left alone', () => {
  const merged = newDir();
  const other = { matcher: 'Write', hooks: [{ type: 'command', command: 'lint' }] };
  write(merged, CODEX_HOOKS, JSON.stringify({ hooks: { PostToolUse: [other] } }));
  init(merged, '--agents', 'codex');
  assert.deepEqual(JSON.parse(read(merged, CODEX_HOOKS)).hooks.PostToolUse, [other, ...CLAUDE_SHAPE.hooks.PostToolUse]);

  const broken = newDir();
  write(broken, CODEX_HOOKS, '{oops');
  const result = init(broken, '--agent');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\.codex\/hooks\.json/);
  assert.equal(read(broken, CODEX_HOOKS), '{oops');
  assert.ok(exists(broken, SHARED_SKILL) && exists(broken, COPILOT_HOOKS) && exists(broken, CLAUDE_SETTINGS));
});

test('edited Copilot hooks and shared skill are kept and reported', () => {
  const projectDir = newDir();
  write(projectDir, COPILOT_HOOKS, '{"version":1,"hooks":{}}\n');
  write(projectDir, SHARED_SKILL, 'ours\n');
  const result = init(projectDir, '--agents', 'copilot');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(projectDir, COPILOT_HOOKS), '{"version":1,"hooks":{}}\n');
  assert.equal(read(projectDir, SHARED_SKILL), 'ours\n');
  assert.match(result.stdout, /kept .*realizepr\.json/i);
  assert.match(result.stdout, /kept .*SKILL\.md/i);
});

test('ignored files of any chosen tool are reported', () => {
  const projectDir = newDir();
  execFileSync('git', ['-C', projectDir, 'init', '-q']);
  write(projectDir, '.gitignore', '.codex/\n');
  assert.match(init(projectDir, '--agent').stdout, /ignored by git.*\.codex\/hooks\.json/i);
});

test('an edited shared skill is reported once even when three tools use it', () => {
  const projectDir = newDir();
  write(projectDir, SHARED_SKILL, 'ours\n');
  const result = init(projectDir, '--agent');
  assert.equal(result.stdout.split(`Kept your edited ${SHARED_SKILL}`).length - 1, 1);
});
