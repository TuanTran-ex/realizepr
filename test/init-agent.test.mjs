import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { HOOK_COMMAND, upsertBlock, mergeHookSettings } from '../agent.mjs';
import { runHub, makeTempDir as makePlainDir } from './helpers.mjs';
// an install needs a git repository (FR-017)
const makeTempDir = (prefix) => { const dir = makePlainDir(prefix); execFileSync('git', ['init', '-q', dir]); return dir; };

const SKILL = '.claude/skills/realizepr-review-page/SKILL.md';
const SETTINGS = '.claude/settings.json';
const AGENT_FILES = ['realizepr.config.json', SKILL, 'AGENTS.md', SETTINGS];
const OUR_ENTRY = { matcher: 'Bash', hooks: [{ type: 'command', command: HOOK_COMMAND }] };

const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');
const exists = (dir, file) => fs.existsSync(path.join(dir, file));
function write(dir, file, text) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
}
function initAgent(projectDir = makeTempDir('realizepr-agent-'), ...extraArgs) {
  return { projectDir, result: runHub(['init', '--yes', '--agent', ...extraArgs], { cwd: projectDir }) };
}

test('the hook command stays silent on machines without realizepr', () => {
  assert.equal(HOOK_COMMAND, 'command -v realizepr >/dev/null 2>&1 && realizepr agent-hook || true');
});

test('init --agent creates the config, skill, AGENTS.md block and hook', () => {
  const { projectDir, result } = initAgent();
  assert.equal(result.status, 0, result.stderr);
  for (const file of AGENT_FILES) assert.ok(exists(projectDir, file), file);
  assert.deepEqual(JSON.parse(read(projectDir, SETTINGS)), { hooks: { PostToolUse: [OUR_ENTRY] } });
  const skill = read(projectDir, SKILL);
  assert.ok(skill.startsWith('---\n'));
  for (const part of ['name: realizepr-review-page', 'description:', 'realizepr guide', 'realizepr scaffold', 'realizepr check', '.realizepr/data/']) assert.ok(skill.includes(part), part);
  const agents = read(projectDir, 'AGENTS.md');
  for (const part of ['<!-- realizepr:start -->', '<!-- realizepr:end -->', SKILL]) assert.ok(agents.includes(part), part);
  assert.ok(!skill.includes('__DATA_DIR__') && !agents.includes('__DATA_DIR__'));
});

test('existing AGENTS.md text survives and a second run changes nothing', () => {
  const projectDir = makeTempDir('realizepr-agent-');
  write(projectDir, 'AGENTS.md', '# Our rules\n\nBe kind.\n');
  initAgent(projectDir);
  assert.ok(read(projectDir, 'AGENTS.md').startsWith('# Our rules\n\nBe kind.\n'));
  const before = AGENT_FILES.map((file) => read(projectDir, file));
  const { result } = initAgent(projectDir);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(AGENT_FILES.map((file) => read(projectDir, file)), before);
});

test('only the text between the markers is replaced, and an edited skill is kept', () => {
  const projectDir = makeTempDir('realizepr-agent-');
  write(projectDir, 'AGENTS.md', 'above\n<!-- realizepr:start -->\nstale\n<!-- realizepr:end -->\nbelow\n');
  write(projectDir, SKILL, 'our own skill\n');
  const { result } = initAgent(projectDir);
  const agents = read(projectDir, 'AGENTS.md');
  assert.ok(agents.startsWith('above\n<!-- realizepr:start -->') && agents.endsWith('<!-- realizepr:end -->\nbelow\n') && !agents.includes('stale'));
  assert.equal(read(projectDir, SKILL), 'our own skill\n');
  assert.match(result.stdout, /kept .*SKILL\.md/i);
});

test('a CRLF AGENTS.md keeps CRLF line endings', () => {
  const merged = upsertBlock('one\r\ntwo\r\n', '<!-- realizepr:start -->\nx\n<!-- realizepr:end -->\n');
  assert.ok(!/[^\r]\n/.test(merged.text));
});

test('a start marker without an end marker leaves AGENTS.md untouched', () => {
  const projectDir = makeTempDir('realizepr-agent-');
  const broken = 'keep\n<!-- realizepr:start -->\nhalf\n';
  write(projectDir, 'AGENTS.md', broken);
  const { result } = initAgent(projectDir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AGENTS\.md/);
  assert.equal(read(projectDir, 'AGENTS.md'), broken);
  assert.ok(exists(projectDir, SKILL) && exists(projectDir, SETTINGS));
});

test('existing settings are kept and our hook is appended once', () => {
  const existing = { permissions: { allow: ['Bash(ls:*)'] }, hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'fmt' }] }], Stop: [] } };
  const first = mergeHookSettings(JSON.stringify(existing));
  assert.equal(first.changed, true);
  assert.deepEqual(JSON.parse(first.text), { ...existing, hooks: { ...existing.hooks, PostToolUse: [...existing.hooks.PostToolUse, OUR_ENTRY] } });
  assert.equal(mergeHookSettings(first.text).changed, false);
});

test('settings that cannot be merged safely are left untouched', () => {
  for (const text of ['{oops', '[]', '{"hooks": []}', '{"hooks": {"PostToolUse": {}}}']) {
    const projectDir = makeTempDir('realizepr-agent-');
    write(projectDir, SETTINGS, text);
    const { result } = initAgent(projectDir);
    assert.equal(result.status, 1, text);
    assert.match(result.stderr, /\.claude\/settings\.json/);
    assert.equal(read(projectDir, SETTINGS), text);
    assert.ok(exists(projectDir, SKILL));
  }
});

test('a legacy config is not shadowed by a new one', () => {
  for (const flag of ['--agent', '--ci']) {
    const projectDir = makeTempDir('realizepr-agent-');
    write(projectDir, 'review-hub.config.json', '{"language":"vi"}\n');
    const result = runHub(['init', '--yes', flag], { cwd: projectDir });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!exists(projectDir, 'realizepr.config.json'), flag);
  }
});

test('files that git ignores are reported', () => {
  const projectDir = makeTempDir('realizepr-agent-');
  execFileSync('git', ['-C', projectDir, 'init', '-q']);
  write(projectDir, '.gitignore', '.claude/\n');
  const { result } = initAgent(projectDir);
  assert.match(result.stdout, /ignored by git.*SKILL\.md/i);
  assert.match(result.stdout, /ignored by git.*settings\.json/i);
  assert.doesNotMatch(result.stdout, /ignored by git.*AGENTS\.md/i);
});

test('init --ci --agent writes both and does not ask to paste a snippet', () => {
  const { projectDir, result } = initAgent(undefined, '--ci');
  assert.equal(result.status, 0, result.stderr);
  assert.ok(exists(projectDir, '.github/workflows/realizepr.yml') && exists(projectDir, SKILL));
  assert.doesNotMatch(result.stdout, /Add this to the project/);
});

test('plain init writes no agent files', () => {
  const projectDir = makeTempDir('realizepr-agent-');
  assert.equal(runHub(['init', '--config-only'], { cwd: projectDir }).status, 0);
  assert.ok(!exists(projectDir, '.claude') && !exists(projectDir, 'AGENTS.md'));
});

test('an end marker alone, or markers in the wrong order, leave AGENTS.md untouched', () => {
  for (const broken of ['keep\n<!-- realizepr:end -->\ntail\n', '<!-- realizepr:end -->\nkeep\n<!-- realizepr:start -->\n']) {
    const projectDir = makeTempDir('realizepr-agent-');
    write(projectDir, 'AGENTS.md', broken);
    const { result } = initAgent(projectDir);
    assert.equal(result.status, 1, broken);
    assert.match(result.stderr, /AGENTS\.md/);
    assert.equal(read(projectDir, 'AGENTS.md'), broken);
  }
});

test('the block is appended after a blank line when the file has no final newline', () => {
  const block = '<!-- realizepr:start -->\nx\n<!-- realizepr:end -->\n';
  assert.equal(upsertBlock('last line', block).text, `last line\n\n${block}`);
});

test('a custom data folder is written into the skill and AGENTS.md', () => {
  const projectDir = makeTempDir('realizepr-agent-');
  write(projectDir, 'realizepr.config.json', '{"dataDir":"reviews/data"}\n');
  initAgent(projectDir);
  for (const file of [SKILL, 'AGENTS.md']) {
    const text = read(projectDir, file);
    assert.ok(text.includes('reviews/data/<repo>-<pr>.json') && !text.includes('.realizepr/data'), file);
  }
});

test('an ignored data folder is reported', () => {
  const projectDir = makeTempDir('realizepr-agent-');
  execFileSync('git', ['-C', projectDir, 'init', '-q']);
  write(projectDir, '.gitignore', '.realizepr/\n');
  const { result } = initAgent(projectDir);
  assert.match(result.stdout, /ignored by git.*\.realizepr\/data\//i);
});
