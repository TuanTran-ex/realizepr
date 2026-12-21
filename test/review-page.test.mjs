// The static review page: sections (FR-001), commit and build time (FR-002), stale warning (FR-003),
// source label (FR-004) and escaping (NFR-012).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { init, parseDiff, renderReview, staleness } from '../src.mjs';
import { repoRoot, runHub, makeTempDir } from './helpers.mjs';

const projectDir = makeTempDir('realizepr-page-');
runHub(['init', '--config-only'], { cwd: projectDir });
init(projectDir);

const addFile = (filePath, lines) => `diff --git a/${filePath} b/${filePath}\nnew file mode 100644\n--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}`).join('\n')}\n`;
const DIFF = addFile('src/webhooks/retry-policy.ts', ['export const max = 3;', 'export const delays = [1, 2, 4];']) + addFile('src/webhooks/webhook-sender.ts', ['export const send = () => 1;']) + addFile('package-lock.json', ['{}']);

function makePr(overrides = {}) {
  const files = parseDiff(DIFF);
  return { meta: { number: 12, title: 'Retry webhooks', url: 'https://example.test/pr/12', headRefOid: 'abcdef1234567890', baseRefName: 'main', headRefName: 'feat/retry', state: 'OPEN', additions: 4, deletions: 0, commits: ['abcdef1234567890'], headCommittedAt: '2026-01-02T10:00:00Z', ...overrides }, files };
}
const example = () => JSON.parse(fs.readFileSync(path.join(repoRoot, 'examples', 'example-pr.json'), 'utf8'));
const BUILT_AT = new Date('2026-01-03T12:30:00Z');
const render = (data, pr = makePr(), options = {}) => renderReview(data, pr, { builtAt: BUILT_AT, ...options });

test('a valid review file builds a page with summary, risks, per-file explanations, diagram and diff', () => {
  const html = render(example());
  for (const part of ['Webhook deliveries now retry', 'A receiver that is down for a long time', 'New file. Defines the maximum attempts', 'class="diagrams"', 'delays', 'retry-policy.ts']) assert.ok(html.includes(part), part);
  assert.ok(!html.includes('data-ungrouped="1"'));
});

test('a review file without a diagram still builds and omits the diagram section', () => {
  const data = example();
  delete data.guide.diagram;
  const html = render(data);
  assert.ok(html.includes('Webhook deliveries now retry'));
  assert.ok(!html.includes('class="diagrams"'));
});

test('every page shows the commit hash and the build time', () => {
  const html = render(example());
  assert.match(html, /<code>abcdef1<\/code>/);
  assert.ok(html.includes('<time datetime="2026-01-03T12:30:00.000Z">2026-01-03T12:30:00.000Z</time>'));
  assert.match(render({ repo: 'a/b', pr: 12 }), /<code>abcdef1<\/code>/);
});

// ---- FR-003 ----

test('staleness: newer commit, unmentioned files, and up to date', () => {
  assert.deepEqual(staleness({ headCommittedAt: '2026-01-02T10:00:00Z', reviewCommittedAt: '2026-01-01T10:00:00Z', unmentioned: [] }), { stale: true, newerCommit: true, unmentioned: [] });
  assert.equal(staleness({ headCommittedAt: '2026-01-02T10:00:00Z', reviewCommittedAt: '2026-01-02T10:00:00Z', unmentioned: [] }).stale, false);
  assert.equal(staleness({ headCommittedAt: '2026-01-02T10:00:00Z', reviewCommittedAt: null, unmentioned: [] }).stale, false);
  assert.equal(staleness({ headCommittedAt: '2026-01-01T00:00:00Z', reviewCommittedAt: '2026-01-02T00:00:00Z', unmentioned: ['x.js'] }).stale, true);
});

test('KB-1: a commit newer than the review file shows the stale warning', () => {
  const html = render(example(), makePr(), { reviewCommittedAt: '2026-01-01T10:00:00Z' });
  assert.ok(html.includes('class="card stale"'));
  assert.ok(html.includes('This description may be stale'));
  assert.ok(html.includes('2026-01-01T10:00:00Z'));
});

test('KB-2: a changed file with no explanation is listed in the warning', () => {
  const data = example();
  data.decisions[0].files = data.decisions[0].files.filter((entry) => entry.match !== 'src/webhooks/webhook-sender.ts');
  const html = render(data, makePr(), { reviewCommittedAt: '2026-01-02T10:00:00Z' });
  const warning = html.match(/<section class="card stale"[\s\S]*?<\/section>/)[0];
  assert.ok(warning.includes('src/webhooks/webhook-sender.ts'));
  assert.ok(!warning.includes('retry-policy.ts'));
  assert.ok(!warning.includes('newer than'));
});

test('KB-3: an up-to-date description shows no warning', () => {
  const html = render(example(), makePr(), { reviewCommittedAt: '2026-01-02T10:00:00Z' });
  assert.ok(!html.includes('class="card stale"'));
});

// ---- FR-004 ----

test('the source label follows the declared author and the diff reminder is always shown', () => {
  const reminder = 'Always check this description against the diff';
  for (const [author, label] of [['agent', 'Written by an AI agent'], ['human', 'Written by a person'], [undefined, 'Author not specified']]) {
    const html = render({ ...example(), author });
    assert.ok(html.includes(label), `${author}: ${label}`);
    assert.ok(html.includes(reminder), author);
  }
});

// ---- NFR-012 ----

const PAYLOAD = '</script><script>window.pwned=1</script><img src=x onerror=window.pwned=1>"\'';

function everyText(value) {
  if (typeof value === 'string') return PAYLOAD;
  if (Array.isArray(value)) return value.map(everyText);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, key === 'state' || key === 'kind' || key === 'author' || key === 'schemaVersion' ? child : everyText(child)]));
  return value;
}

test('script payloads in any text field are inert', () => {
  const clean = render(example());
  const data = everyText(example());
  data.repo = 'acme/widgets'; data.pr = 12;
  // matching rules stay real so the files are still grouped; every other string carries the payload
  data.decisions.forEach((decision, index) => { decision.files = example().decisions[index].files.map((entry) => ({ ...entry, what: PAYLOAD, look: PAYLOAD })); });
  data.skip = [{ match: 'package-lock.json', reason: PAYLOAD }];
  data.notes = { 'a.js': PAYLOAD };
  data.author = 'agent';
  const html = render(data, makePr({ title: PAYLOAD, headRefName: PAYLOAD, baseRefName: PAYLOAD }));
  assert.ok(!html.includes('<img'), 'no raw img tag');
  assert.ok(!html.includes('window.pwned=1</script>') || html.split('window.pwned=1</script>').length === 1, 'payload script never closes a tag');
  assert.equal(html.split('<script').length, clean.split('<script').length, 'no extra script element');
  assert.ok(html.includes('&lt;script&gt;window.pwned=1&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=window.pwned=1&gt;'));
});

// ---- review r1: stale warning escaping, notes, author whitelist ----

test('a file named in notes is not listed as unmentioned', () => {
  const data = example();
  data.decisions[0].files = data.decisions[0].files.filter((entry) => entry.match !== 'src/webhooks/webhook-sender.ts');
  data.notes = { 'src/webhooks/webhook-sender.ts': 'Sends the webhook.' };
  const html = render(data, makePr(), { reviewCommittedAt: '2026-01-02T10:00:00Z' });
  assert.ok(!html.includes('class="card stale"'));
});

test('file names in the stale warning are escaped', () => {
  const evil = 'src/<img src=x onerror=window.pwned=1>.ts';
  const pr = { ...makePr(), files: [...makePr().files, ...parseDiff(addFile(evil, ['x']))] };
  const html = render(example(), pr, { reviewCommittedAt: '2026-01-02T10:00:00Z' });
  const warning = html.match(/<section class="card stale"[\s\S]*?<\/section>/)[0];
  assert.ok(warning.includes('&lt;img src=x onerror=window.pwned=1&gt;'));
  assert.ok(!warning.includes('<img'));
});

test('an author outside the allowed values is shown as unspecified and never echoed', () => {
  const html = render({ ...example(), author: '"><script>window.pwned=1</script>' });
  assert.ok(html.includes('data-source="unspecified"'));
  assert.ok(html.includes('Author not specified'));
  assert.ok(!html.includes('window.pwned=1</script>'));
});

test('the commit and review dates in the stale warning are escaped', () => {
  // Date.parse accepts a trailing parenthesised comment, so markup can ride along with a valid date
  const html = render(example(), makePr({ headCommittedAt: '2026-01-02 10:00:00 (<b id=head>)' }), { reviewCommittedAt: '2026-01-01 10:00:00 (<i id=review>)' });
  const warning = html.match(/<section class="card stale"[\s\S]*?<\/section>/)[0];
  assert.ok(warning.includes('is newer than this review file'));
  assert.ok(warning.includes('&lt;b id=head&gt;') && warning.includes('&lt;i id=review&gt;'));
  assert.ok(!warning.includes('<b id=') && !warning.includes('<i id='));
});
