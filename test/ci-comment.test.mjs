import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildCommentBody, upsertComment, COMMENT_MARKER } from '../ci.mjs';
import { runHub, makeTempDir } from './helpers.mjs';

test('comment body starts with the marker and states link, files and check result', () => {
  const body = buildCommentBody({ url: 'https://example.test/page', fileCount: 3, checkPassed: true });
  assert.equal(body.split('\n')[0], COMMENT_MARKER);
  assert.match(body, /https:\/\/example\.test\/page/);
  assert.match(body, /3 files/);
  assert.match(body, /check passed/);
  assert.match(buildCommentBody({ url: 'u', checkPassed: false }), /check failed/);
});

const fakeGh = (existingIds) => {
  const calls = [];
  return { calls, runGh: (args) => { calls.push(args); return args.includes('--jq') ? existingIds : ''; } };
};

test('creates a comment when none exists', () => {
  const { calls, runGh } = fakeGh('');
  assert.equal(upsertComment({ repo: 'acme/widgets', pr: 12, body: 'BODY', runGh }), 'created');
  assert.deepEqual(calls.at(-1), ['api', '-X', 'POST', 'repos/acme/widgets/issues/12/comments', '-f', 'body=BODY']);
});

test('updates the first existing comment instead of adding another', () => {
  const { calls, runGh } = fakeGh('555\n777\n');
  assert.equal(upsertComment({ repo: 'acme/widgets', pr: 12, body: 'BODY', runGh }), 'updated');
  assert.deepEqual(calls.at(-1), ['api', '-X', 'PATCH', 'repos/acme/widgets/issues/comments/555', '-f', 'body=BODY']);
});

test('ci-comment without --url exits 2', () => {
  const result = runHub(['ci-comment'], { cwd: makeTempDir() });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: realizepr ci-comment/);
});

// ---- FR-022 (M2): one comment with the link and the command that opens this PR locally ----

test('the comment carries the page link and the open command of that PR', () => {
  const body = buildCommentBody({ url: 'https://example.test/page', pr: 12 });
  assert.match(body, /\*\*Review page:\*\* https:\/\/example\.test\/page/);
  assert.ok(body.includes('`realizepr open 12`'));
});

test('a PR value that is not a number never reaches the comment', () => {
  const body = buildCommentBody({ url: 'u', pr: '12`; rm -rf /' });
  assert.ok(!body.includes('realizepr open'));
});

// a GitHub CLI that keeps comments in a file, so two CI runs can be compared
function statefulGh() {
  const dir = makeTempDir('realizepr-comments-');
  const store = path.join(dir, 'comments.json');
  fs.writeFileSync(store, '[]');
  fs.writeFileSync(path.join(dir, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const store = ${JSON.stringify(store)};
const comments = JSON.parse(fs.readFileSync(store, 'utf8'));
const args = process.argv.slice(2);
const body = (args[args.indexOf('-f') + 1] || '').replace(/^body=/, '');
if (args.includes('--jq')) { process.stdout.write(comments.map((c) => c.id).join('\\n')); }
else if (args.includes('PATCH')) { const id = Number(args[args.length - 3].split('/').pop()); comments.find((c) => c.id === id).body = body; }
else if (args.includes('POST')) { comments.push({ id: comments.length + 1, body }); }
fs.writeFileSync(store, JSON.stringify(comments));
`, { mode: 0o755 });
  return { env: { PATH: `${dir}${path.delimiter}${process.env.PATH}` }, comments: () => JSON.parse(fs.readFileSync(store, 'utf8')) };
}

test('CI runs twice: the PR has exactly one comment and its link belongs to the latest run', () => {
  const gh = statefulGh();
  const cwd = makeTempDir();
  const comment = (run) => runHub(['ci-comment', '--url', `https://example.test/runs/${run}`, '--repo', 'acme/widgets', '--pr', '12', '--files', '3'], { cwd, env: gh.env });
  assert.match(comment(1).stdout, /comment created/);
  assert.match(comment(2).stdout, /comment updated/);
  const comments = gh.comments();
  assert.equal(comments.length, 1);
  assert.ok(comments[0].body.includes('https://example.test/runs/2') && !comments[0].body.includes('/runs/1'));
  assert.ok(comments[0].body.includes('`realizepr open 12`'));
});
