import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { reminderSkipReason, buildReminderBody, runCiMissing, COMMENT_MARKER } from '../ci.mjs';
import { runHub, makeTempDir } from './helpers.mjs';

const event = (over = {}) => ({
  repository: { full_name: 'acme/widgets' },
  pull_request: { number: 12, draft: false, user: { type: 'User' }, head: { repo: { full_name: 'acme/widgets' } }, ...over },
});

function projectWithEvent(payload, config) {
  const projectDir = makeTempDir('realizepr-missing-');
  const eventFile = path.join(projectDir, 'event.json');
  fs.writeFileSync(eventFile, typeof payload === 'string' ? payload : JSON.stringify(payload));
  if (config !== undefined) fs.writeFileSync(path.join(projectDir, 'realizepr.config.json'), typeof config === 'string' ? config : JSON.stringify(config));
  return { projectDir, env: { GITHUB_EVENT_PATH: eventFile, GITHUB_REPOSITORY: 'acme/widgets' } };
}

function run(payload, config, runGh) {
  const { projectDir, env } = projectWithEvent(payload, config);
  const calls = [], lines = [];
  runCiMissing({ env, cwd: projectDir, log: (line) => lines.push(line), runGh: runGh || ((args) => { calls.push(args); return ''; }) });
  return { calls, lines };
}

test('the reminder is skipped for drafts, forks, bots, non pull requests and when turned off', () => {
  assert.equal(reminderSkipReason({ event: event(), remindMissing: true }), null);
  assert.equal(reminderSkipReason({ event: event(), remindMissing: false }), 'disabled');
  assert.equal(reminderSkipReason({ event: {}, remindMissing: true }), 'not-a-pull-request');
  assert.equal(reminderSkipReason({ event: event({ draft: true }), remindMissing: true }), 'draft');
  assert.equal(reminderSkipReason({ event: event({ head: { repo: { full_name: 'other/widgets' } } }), remindMissing: true }), 'fork');
  assert.equal(reminderSkipReason({ event: event({ head: { repo: null } }), remindMissing: true }), 'fork');
  assert.equal(reminderSkipReason({ event: event({ user: { type: 'Bot' } }), remindMissing: true }), 'bot');
});

test('the reminder says the page is optional, how to create it and how to turn the reminder off', () => {
  const body = buildReminderBody({ repo: 'acme/widgets', pr: 12 });
  assert.equal(body.split('\n')[0], COMMENT_MARKER);
  for (const part of ['optional', 'realizepr scaffold acme/widgets 12', 'ci.remindMissing']) assert.ok(body.includes(part), part);
});

test('ci-missing posts one reminder comment', () => {
  const { calls } = run(event());
  const posts = calls.filter((args) => args.includes('POST'));
  assert.equal(posts.length, 1);
  assert.ok(posts[0].includes('repos/acme/widgets/issues/12/comments'));
});

test('ci-missing posts nothing when the project turns the reminder off', () => {
  const { calls, lines } = run(event(), { ci: { remindMissing: false } });
  assert.deepEqual(calls, []);
  assert.match(lines.join('\n'), /disabled/);
});

test('a failing comment call is only a warning', () => {
  const { lines } = run(event(), undefined, () => { throw new Error('HTTP 403\nmore'); });
  assert.match(lines.join('\n'), /warning.*HTTP 403/i);
});

test('the ci-missing command always exits 0', () => {
  const bare = runHub(['ci-missing'], { cwd: makeTempDir(), env: { GITHUB_EVENT_PATH: '', GITHUB_REPOSITORY: '' } });
  assert.equal(bare.status, 0, bare.stderr);
  for (const [payload, config] of [['{not json', undefined], [event(), '{broken'], [event(), { plugins: ['./nope.mjs'] }]]) {
    const { projectDir, env } = projectWithEvent(payload, config);
    const result = runHub(['ci-missing'], { cwd: projectDir, env: { ...env, PATH: projectDir } });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /warning/i);
  }
});

test('ci-missing posts nothing for draft, fork and bot pull requests', () => {
  for (const [over, reason] of [[{ draft: true }, 'draft'], [{ head: { repo: { full_name: 'other/widgets' } } }, 'fork'], [{ user: { type: 'Bot' } }, 'bot']]) {
    const { calls, lines } = run(event(over));
    assert.deepEqual(calls, [], reason);
    assert.deepEqual(lines, [`no reminder: ${reason}`]);
  }
});

test('the posted comment carries the marker and the instructions', () => {
  const { calls } = run(event());
  const body = calls.find((args) => args.includes('POST')).at(-1);
  assert.equal(body, `body=${buildReminderBody({ repo: 'acme/widgets', pr: 12 })}`);
  assert.ok(body.startsWith(`body=${COMMENT_MARKER}\n`));
});

test('an existing sticky comment is updated, not duplicated', () => {
  const calls = [];
  const { lines } = run(event(), undefined, (args) => { calls.push(args); return args.includes('--jq') ? '555\n' : ''; });
  assert.ok(calls.at(-1).includes('PATCH') && calls.at(-1).includes('repos/acme/widgets/issues/comments/555'));
  assert.ok(!calls.some((args) => args.includes('POST')));
  assert.match(lines.join('\n'), /updated/);
});

test('the repository comes from the event when GITHUB_REPOSITORY is unset', () => {
  const { projectDir, env } = projectWithEvent(event());
  const calls = [];
  runCiMissing({ env: { GITHUB_EVENT_PATH: env.GITHUB_EVENT_PATH }, cwd: projectDir, log: () => {}, runGh: (args) => { calls.push(args); return ''; } });
  assert.ok(calls.at(-1).includes('repos/acme/widgets/issues/12/comments'));
});

test('a pull request whose head repository is unknown counts as a fork', () => {
  assert.equal(reminderSkipReason({ event: { pull_request: { head: { repo: null } } }, remindMissing: true }), 'fork');
});
