// The reminder to create a review page (FR-029..FR-032, FEAT-008 KB-1..KB-3): once per PR, quiet for draft, fork and
// bot PRs, optional required mode, and the agent hook after `gh pr create`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runCiMissing, buildRequiredBody, COMMENT_MARKER, listPublishers } from '../ci.mjs';
import { loadConfig } from '../config.mjs';
import { runHub, makeTempDir, repoRoot } from './helpers.mjs';

const event = (over = {}, repository = 'acme/widgets') => ({
  repository: { full_name: repository },
  pull_request: { number: 7, draft: false, user: { type: 'User' }, head: { repo: { full_name: repository } }, ...over },
});

function project(payload, config) {
  const dir = makeTempDir('realizepr-reminder-');
  fs.writeFileSync(path.join(dir, 'event.json'), JSON.stringify(payload));
  if (config !== undefined) fs.writeFileSync(path.join(dir, 'realizepr.config.json'), JSON.stringify(config));
  return { dir, env: { GITHUB_EVENT_PATH: path.join(dir, 'event.json'), GITHUB_REPOSITORY: 'acme/widgets' } };
}

// a fake GitHub that remembers its comments, like a PR does between two CI runs
function fakeGitHub() {
  const comments = [];
  const calls = [];
  const runGh = (args) => {
    calls.push(args);
    if (args.includes('--jq')) return comments.length ? '101\n' : '';
    const bodyArg = args.find((arg) => arg.startsWith('body='));
    if (args.includes('POST')) comments.push(bodyArg.slice(5));
    if (args.includes('PATCH')) comments[0] = bodyArg.slice(5);
    return '';
  };
  return { comments, calls, runGh };
}

const run = (payload, config, github = fakeGitHub()) => {
  const { dir, env } = project(payload, config);
  const lines = [];
  const result = runCiMissing({ env, cwd: dir, log: (line) => lines.push(line), runGh: github.runGh });
  return { ...github, lines, result };
};

test('WBS-8.1 / KB-1: a PR without a data file gets one reminder over two CI runs, and the check stays green', () => {
  const github = fakeGitHub();
  const { dir, env } = project(event());
  for (let round = 0; round < 2; round++) {
    const result = runCiMissing({ env, cwd: dir, log: () => {}, runGh: github.runGh });
    assert.deepEqual(result, { required: false });
  }
  assert.equal(github.comments.length, 1);
  assert.equal(github.calls.filter((args) => args.includes('POST')).length, 1);
  assert.ok(github.comments[0].startsWith(COMMENT_MARKER) && github.comments[0].includes('optional, nothing is blocked'));
});

test('WBS-8.2 / KB-3: no reminder for a draft, a fork or a bot, in the default and in the required mode', () => {
  const cases = [event({ draft: true }), event({ head: { repo: { full_name: 'someone/widgets' } } }), event({ user: { type: 'Bot' } })];
  for (const config of [undefined, { ci: { requirePage: true } }]) {
    for (const payload of cases) {
      const github = run(payload, config);
      assert.equal(github.calls.length, 0, JSON.stringify(payload.pull_request));
      assert.deepEqual(github.result, { required: false });
    }
  }
});

test('WBS-8.3 / KB-2: required mode asks for the page and turns the check red', () => {
  const github = run(event(), { ci: { requirePage: true } });
  assert.deepEqual(github.result, { required: true });
  assert.equal(github.comments.length, 1);
  assert.match(github.comments[0], /Review page required/);
  assert.match(github.comments[0], /realizepr scaffold acme\/widgets 7/);
  assert.match(github.lines.join('\n'), /::error::.*realizepr scaffold acme\/widgets 7/);
  assert.equal(buildRequiredBody({ repo: 'acme/widgets', pr: 7 }).startsWith(COMMENT_MARKER), true);
});

test('WBS-8.3: the required mode is off by default and independent of the reminder switch', () => {
  assert.equal(loadConfig(makeTempDir()).ci.requirePage, false);
  assert.deepEqual(run(event(), {}).result, { required: false });
  assert.deepEqual(run(event(), { ci: { requirePage: false } }).result, { required: false });
  // reminders off, page required: the check is still red and says why
  const strict = run(event(), { ci: { remindMissing: false, requirePage: true } });
  assert.deepEqual(strict.result, { required: true });
  // reminders off, page not required: silent
  const quiet = run(event(), { ci: { remindMissing: false } });
  assert.deepEqual(quiet.result, { required: false });
  assert.equal(quiet.calls.length, 0);
});

test('WBS-8.3: the command exits 1 in required mode, 0 otherwise', () => {
  const bin = makeTempDir('realizepr-gh-');
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nexit 0\n');
  fs.chmodSync(path.join(bin, 'gh'), 0o755);
  const env = (base) => ({ ...base, PATH: `${bin}${path.delimiter}${process.env.PATH}` });
  const required = project(event(), { ci: { requirePage: true } });
  const result = runHub(['ci-missing'], { cwd: required.dir, env: env(required.env) });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error::No review page for this pull request/);
  const optional = project(event(), {});
  assert.equal(runHub(['ci-missing'], { cwd: optional.dir, env: env(optional.env) }).status, 0);
  const draft = project(event({ draft: true }), { ci: { requirePage: true } });
  assert.equal(runHub(['ci-missing'], { cwd: draft.dir, env: env(draft.env) }).status, 0);
});

test('WBS-8.3: a wrong type for ci.requirePage stops the build and names the field', () => {
  for (const bad of ['yes', 1, null, 'true']) {
    const dir = makeTempDir('realizepr-badtype-');
    fs.writeFileSync(path.join(dir, 'realizepr.config.json'), JSON.stringify({ ci: { requirePage: bad } }));
    assert.throws(() => loadConfig(dir), /ci\.requirePage must be true or false/);
    const result = runHub(['build'], { cwd: dir });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /ci\.requirePage must be true or false/);
  }
});

test('WBS-8.3 / NFR-010: every workflow runs the reminder from the base checkout, so a PR cannot turn the requirement off', () => {
  for (const publisher of listPublishers(repoRoot)) {
    const workflow = fs.readFileSync(path.join(repoRoot, 'ci', 'templates', `${publisher}.yml`), 'utf8');
    const step = workflow.split('\n').findIndex((line) => line.includes('run: realizepr ci-missing'));
    assert.ok(step > 0, publisher);
    const stepText = workflow.split('\n').slice(step - 2, step + 1).join('\n');
    assert.ok(!stepText.includes('realizepr-pr') && !stepText.includes('working-directory'), publisher);
    // the first checkout is the base branch; the PR lands in a separate folder
    assert.match(workflow, /ref: \$\{\{ github\.event\.pull_request\.base\.ref \}\}/);
    assert.match(workflow, /path: realizepr-pr/);
  }
});

// ---- the agent hook (FR-032)

const hookInput = (command, output, cwd) => JSON.stringify({ cwd, tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: output } });
const PR_URL = 'https://github.com/acme/widgets/pull/9';

test('WBS-8.4: after the agent opens a PR the hook reminds it to create the data file', () => {
  const dir = makeTempDir('realizepr-hook-');
  const result = runHub(['agent-hook'], { cwd: dir, input: hookInput('gh pr create --fill', `${PR_URL}\n`, dir) });
  assert.equal(result.status, 0);
  const reply = JSON.parse(result.stdout);
  assert.match(reply.hookSpecificOutput.additionalContext, /acme\/widgets#9 was just opened and has no review page yet/);
  assert.match(reply.hookSpecificOutput.additionalContext, /realizepr-review-page skill/);
});

test('WBS-8.4: the hook stays quiet for other commands and when the page exists', () => {
  const dir = makeTempDir('realizepr-hook-');
  assert.equal(runHub(['agent-hook'], { cwd: dir, input: hookInput('git push', `${PR_URL}\n`, dir) }).stdout, '');
  fs.mkdirSync(path.join(dir, '.realizepr', 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.realizepr', 'data', 'acme-widgets-9.json'), JSON.stringify({ repo: 'acme/widgets', pr: 9 }));
  assert.equal(runHub(['agent-hook'], { cwd: dir, input: hookInput('gh pr create', `${PR_URL}\n`, dir) }).stdout, '');
});

test('WBS-8.4: a command listed in agent.prCommands counts as opening a PR', () => {
  const dir = makeTempDir('realizepr-hook-');
  fs.writeFileSync(path.join(dir, 'realizepr.config.json'), JSON.stringify({ agent: { prCommands: ['./scripts/open-pr.sh'] } }));
  assert.match(runHub(['agent-hook'], { cwd: dir, input: hookInput('./scripts/open-pr.sh feature', `${PR_URL}\n`, dir) }).stdout, /was just opened/);
  assert.equal(runHub(['agent-hook'], { cwd: dir, input: hookInput('gh pr create', `${PR_URL}\n`, dir) }).stdout, '');
});

test('WBS-8.3: when the comment cannot be posted the page is still required, and an optional reminder stays green', () => {
  const failing = { calls: [], comments: [], runGh: () => { throw new Error('HTTP 403: Resource not accessible by integration'); } };
  const strict = run(event(), { ci: { requirePage: true } }, failing);
  assert.deepEqual(strict.result, { required: true });
  assert.match(strict.lines.join('\n'), /warning: no reminder posted \(HTTP 403/);
  assert.match(strict.lines.join('\n'), /::error::No review page/);
  assert.deepEqual(run(event(), {}, failing).result, { required: false });
});
