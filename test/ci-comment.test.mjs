import { test } from 'node:test';
import assert from 'node:assert/strict';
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
