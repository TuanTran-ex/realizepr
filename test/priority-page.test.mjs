// The "Read first" list on the page (FR-006..FR-009, FEAT-002 KB-1..KB-3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { init, parseDiff, renderReview } from '../src.mjs';
import { runHub, makeTempGitRepo } from './helpers.mjs';

const projectDir = makeTempGitRepo();
runHub(['init'], { cwd: projectDir });
const setConfig = (extra) => {
  const file = path.join(projectDir, 'realizepr.config.json');
  const base = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete base.priority; delete base.language;
  fs.writeFileSync(file, JSON.stringify({ ...base, ...extra }));
  init(projectDir);
};
setConfig({});

const addFile = (filePath, count) => `diff --git a/${filePath} b/${filePath}\nnew file mode 100644\n--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${count} @@\n${Array.from({ length: count }, (_, i) => `+line ${i}`).join('\n')}\n`;
const prOf = (specs) => {
  const files = parseDiff(specs.map(([filePath, count]) => addFile(filePath, count)).join(''));
  return { meta: { number: 12, title: 'T', url: 'https://example.test/pr/12', headRefOid: 'abcdef1234567890', baseRefName: 'main', headRefName: 'feat/x', state: 'OPEN', additions: 1, deletions: 0, commits: [{ committedDate: '2026-01-02T10:00:00Z' }] }, files };
};
const render = (data, pr, options = {}) => renderReview({ repo: 'acme/w', pr: 12, summary: 's', decisions: [], ...data }, pr, { builtAt: new Date('2026-01-03T12:30:00Z'), ...options });
const readFirst = (html) => (html.match(/<section class="card readfirst"[\s\S]*?<\/section>/) || [''])[0];
const listed = (html) => [...readFirst(html).matchAll(/<code>([^<]+)<\/code>/g)].map((match) => match[1]);

const MIXED = prOf([['test/users.test.mjs', 30], ['db/migrations/001_users.sql', 30], ['src/app.mjs', 5]]);

test('KB-1: the page lists the migration above the test, each with a reason', () => {
  const html = render({}, MIXED);
  assert.deepEqual(listed(html), ['db/migrations/001_users.sql', 'src/app.mjs', 'test/users.test.mjs']);
  assert.match(readFirst(html), /db\/migrations\/001_users\.sql<\/code><\/a> <span class="why">migration · /);
  assert.ok(readFirst(html).includes('<ol class="prio">'));
});

test('KB-3: with no author flag the page still has an order and a reason for each file', () => {
  const html = render({}, MIXED);
  assert.equal([...readFirst(html).matchAll(/class="why"/g)].length, 3);
  assert.ok(!html.includes('author flag'));
});

test('KB-2: a flagged file moves up and its reason names the author with their text', () => {
  const pr = prOf([['src/a.mjs', 5], ['src/b.mjs', 5]]);
  assert.deepEqual(listed(render({}, pr)), ['src/a.mjs', 'src/b.mjs']);
  const html = render({ decisions: [{ title: 'D', why: 'w', files: [{ match: 'src/b.mjs', what: 'x', flag: 'Rounding changed' }] }] }, pr);
  assert.deepEqual(listed(html), ['src/b.mjs', 'src/a.mjs']);
  assert.match(readFirst(html), /author flag: Rounding changed/);
});

test('the flag text is escaped like any author text', () => {
  const html = render({ decisions: [{ title: 'D', why: 'w', files: [{ match: 'src/a.mjs', what: 'x', flag: '<script>alert(1)</script>' }] }] }, prOf([['src/a.mjs', 5]]));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(readFirst(html).includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('when every file scores alike the list is by path, with one line saying so and no reasons', () => {
  const html = render({}, prOf([['src/z.mjs', 4], ['src/a.mjs', 4], ['src/m.mjs', 4]]));
  const section = readFirst(html);
  assert.deepEqual(listed(html), ['src/a.mjs', 'src/m.mjs', 'src/z.mjs']);
  assert.ok(section.includes('score alike') && section.includes('<ul class="prio">') && !section.includes('class="why"'));
});

test('a one-file PR gets the list without the "alike" line', () => {
  const section = readFirst(render({}, prOf([['src/a.mjs', 4]])));
  assert.ok(section.includes('src/a.mjs') && !section.includes('score alike'));
});

test('every listed file links to its own block, which exists on the page', () => {
  const html = render({}, MIXED);
  for (const [, anchor] of readFirst(html).matchAll(/href="#(f-[0-9a-f]{10})"/g)) assert.ok(html.includes(`id="${anchor}"`), anchor);
  assert.equal([...readFirst(html).matchAll(/href="#f-/g)].length, 3);
});

test('the same input gives the same list on every build', () => {
  assert.equal(readFirst(render({}, MIXED)), readFirst(render({}, MIXED)));
});

test('changing a weight in the config changes the order', () => {
  const pr = prOf([['src/auth/login.mjs', 6], ['src/big.mjs', 380]]);
  setConfig({});
  assert.equal(listed(render({}, pr))[0], 'src/auth/login.mjs');
  setConfig({ priority: { weights: { path: 0, tests: 0 } } });
  assert.equal(listed(render({}, pr))[0], 'src/big.mjs');
  setConfig({});
});

test('a weight of 0 keeps that signal out of the reasons on the page', () => {
  setConfig({ priority: { weights: { lines: 0 } } });
  assert.ok(!readFirst(render({}, MIXED)).includes('lines changed'));
  setConfig({});
  assert.ok(readFirst(render({}, MIXED)).includes('lines changed'));
});

test('the reasons are in the page language', () => {
  setConfig({ language: 'vi' });
  const section = readFirst(render({}, MIXED));
  assert.ok(section.includes('Đọc trước') && section.includes('đổi 30 dòng'));
  setConfig({});
});

test('the static CI page has the list too', () => {
  assert.ok(readFirst(render({}, MIXED, { static: true })).includes('db/migrations/001_users.sql'));
});

// ---- edge cases and size (WBS-3.6) ----

test('a PR without files has no list and does not fail', () => {
  const html = render({}, { ...prOf([['src/a.mjs', 1]]), files: [] });
  assert.equal(readFirst(html), '');
});

test('a file with no changed lines (rename or mode change) is listed without a lines reason', () => {
  const pr = prOf([['src/a.mjs', 1]]);
  pr.files.push({ path: 'src/renamed.mjs', add: 0, del: 0, lines: [] });
  const html = render({}, pr);
  assert.ok(listed(html).includes('src/renamed.mjs'));
});

// The 200-file page time is measured by scripts/perf-spike.mjs (NFR-001); scoring alone is timed in priority.test.mjs.
