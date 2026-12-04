import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { findPullRequest } from '../agent.mjs';
import { runHub, makeTempDir } from './helpers.mjs';

const LINK = 'https://github.com/acme/widgets/pull/12';

function project(config = {}) {
  const projectDir = makeTempDir('realizepr-hook-');
  fs.writeFileSync(path.join(projectDir, 'realizepr.config.json'), typeof config === 'string' ? config : JSON.stringify(config));
  return projectDir;
}

const payload = (projectDir, command, response = { stdout: `${LINK}\n`, stderr: '' }, toolName = 'Bash') =>
  JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: toolName, cwd: projectDir, tool_input: { command }, tool_response: response });

// runs from another folder: the project is taken from the hook input
function hook(rawInput) {
  const result = runHub(['agent-hook'], { cwd: makeTempDir(), input: rawInput });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const contextOf = (stdout) => {
  const output = JSON.parse(stdout).hookSpecificOutput;
  assert.equal(output.hookEventName, 'PostToolUse');
  return output.additionalContext;
};

test('opening a PR asks the agent for the review page', () => {
  const context = contextOf(hook(payload(project(), 'gh pr create --fill')));
  for (const part of ['acme/widgets', '#12', 'realizepr-review-page', 'optional']) assert.ok(context.includes(part), part);
});

test('a tool response given as plain text still works', () => {
  assert.match(contextOf(hook(payload(project(), 'gh pr create', `done: ${LINK}`))), /acme\/widgets#12/);
});

test('the hook stays silent for other commands, tools, output without a link and bad input', () => {
  const projectDir = project();
  for (const rawInput of [
    payload(projectDir, 'git status'),
    payload(projectDir, 'gh pr create', { stdout: 'aborted', stderr: '' }),
    payload(projectDir, 'gh pr create', undefined, 'Read'),
    payload(project('{broken'), 'gh pr create'),
    '', '{bad', 'null',
  ]) assert.equal(hook(rawInput), '', rawInput);
});

test('the hook stays silent when the data file already exists', () => {
  const projectDir = project();
  const dataDir = path.join(projectDir, '.realizepr', 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'broken.json'), '{');
  fs.writeFileSync(path.join(dataDir, 'widgets-12.json'), JSON.stringify({ repo: 'acme/widgets', pr: 12 }));
  assert.equal(hook(payload(projectDir, 'gh pr create')), '');
});

test('the last PR link wins', () => {
  assert.deepEqual(findPullRequest(`see https://github.com/acme/widgets/pull/3\ncreated ${LINK}\n`), { repo: 'acme/widgets', number: 12 });
  assert.equal(findPullRequest('https://github.com/acme/widgets/issues/12'), null);
});

test('teams can add their own PR command', () => {
  const projectDir = project({ agent: { prCommands: ['my-pr-tool create'] } });
  assert.match(contextOf(hook(payload(projectDir, 'python3 my-pr-tool create --base main'))), /acme\/widgets#12/);
  assert.equal(hook(payload(projectDir, 'gh pr create')), '');
});

test('an empty pattern matches nothing and a non-list falls back to the default', () => {
  assert.equal(hook(payload(project({ agent: { prCommands: ['', '  '] } }), 'gh pr create')), '');
  const projectDir = project({ agent: { prCommands: 'oops' } });
  assert.equal(hook(payload(projectDir, 'git status')), '');
  assert.match(contextOf(hook(payload(projectDir, 'gh pr create'))), /acme\/widgets#12/);
});

test('guide prints the writing guide and where the example file is', () => {
  const result = runHub(['guide'], { cwd: makeTempDir() });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /# Writing the data file for a PR/);
  const example = result.stdout.match(/Example data file: (.+example-pr\.json)/)[1];
  assert.ok(path.isAbsolute(example) && fs.existsSync(example));
});

const copilotPayload = (projectDir, toolArgs, toolName = 'bash') =>
  JSON.stringify({ sessionId: 's', cwd: projectDir, toolName, toolArgs, toolResult: { resultType: 'success', textResultForLlm: `${LINK}\n` } });

test('GitHub Copilot is answered in its own shape', () => {
  const projectDir = project();
  for (const toolArgs of [{ command: 'gh pr create' }, JSON.stringify({ command: 'gh pr create' }), 'gh pr create']) {
    const output = JSON.parse(hook(copilotPayload(projectDir, toolArgs)));
    assert.deepEqual(Object.keys(output), ['additionalContext']);
    assert.match(output.additionalContext, /acme\/widgets#12/);
  }
});

test('Copilot is not answered for other tools, other commands or the Claude-format payload', () => {
  const projectDir = project();
  assert.equal(hook(copilotPayload(projectDir, { command: 'gh pr create' }, 'view')), '');
  assert.equal(hook(copilotPayload(projectDir, { command: 'git status' })), '');
  assert.equal(hook(copilotPayload(projectDir, null)), '');
  const claudeFormat = { hook_event_name: 'PostToolUse', cwd: projectDir, tool_name: 'Bash', tool_input: { command: 'gh pr create' }, tool_result: { result_type: 'success', text_result_for_llm: LINK } };
  assert.equal(hook(JSON.stringify(claudeFormat)), '');
});

test('the message names the skill without tying it to one tool folder', () => {
  const context = contextOf(hook(payload(project(), 'gh pr create')));
  assert.ok(context.includes('realizepr-review-page') && !context.includes('.claude/'));
});

test('only the command field of a Copilot argument string counts', () => {
  const toolArgs = JSON.stringify({ command: 'git status', description: 'gh pr create' });
  assert.equal(hook(copilotPayload(project(), toolArgs)), '');
});

test('a Copilot powershell call is read like a bash call', () => {
  assert.match(hook(copilotPayload(project(), { command: 'gh pr create' }, 'powershell')), /acme\/widgets#12/);
});

test('help does not tie agent-hook to one tool', () => {
  const help = runHub(['help'], { cwd: makeTempDir() }).stdout;
  assert.match(help, /agent-hook +answer the agent hook/);
});
