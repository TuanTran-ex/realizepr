// `realizepr stats` (FR-033, FR-034, FEAT-010 KB-1, KB-2): counted on this machine from one gh query.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseStatsArgs, collectStats, formatStats, hasPage, DEFAULT_LIMIT } from '../stats.mjs';
import { OpenError } from '../open.mjs';
import { runHub, makeTempDir } from './helpers.mjs';
import { translator } from '../installer.mjs';
import { repoRoot } from './helpers.mjs';

const t = translator({ toolRoot: repoRoot, projectRoot: repoRoot, language: 'en' });
const tVi = translator({ toolRoot: repoRoot, projectRoot: repoRoot, language: 'vi' });
const config = { projectRoot: '/work/app', dataDir: '/work/app/.realizepr/data', defaultRepo: null };
const pr = (number, ...paths) => ({ number, createdAt: '2026-12-10T00:00:00Z', files: paths.map((file) => ({ path: file })) });
const page = (number) => pr(number, 'src/a.js', `.realizepr/data/app-${number}.json`);
const plain = (number) => pr(number, 'src/a.js');

test('defaults: the last 30 days and at most 500 PRs; --since and --limit change them', () => {
  const now = new Date('2026-12-20T10:00:00Z');
  assert.deepEqual(parseStatsArgs([], now), { since: '2026-11-20', limit: DEFAULT_LIMIT });
  assert.equal(DEFAULT_LIMIT, 500);
  assert.deepEqual(parseStatsArgs(['--since', '2026-12-01', '--limit', '50'], now), { since: '2026-12-01', limit: 50 });
});

test('a wrong --since or --limit is an error with exit code 2 that names the option', () => {
  for (const [args, pattern] of [[['--since', 'yesterday'], /--since/], [['--since', '2026-13-40'], /--since/], [['--since'], /--since/], [['--limit', '0'], /--limit/], [['--limit', 'many'], /--limit/], [['--limit', '1.5'], /--limit/], [['--since', '2026-02-30'], /--since/], [['--since', '2026-04-31'], /--since/]]) {
    assert.throws(() => parseStatsArgs(args), (error) => error instanceof OpenError && error.exitCode === 2 && pattern.test(error.message), args.join(' '));
  }
});

test('a PR has a page when it changes a *.json file directly in the data folder', () => {
  assert.equal(hasPage(plain(1).files, config), false);
  assert.equal(hasPage(page(1).files, config), true);
  assert.equal(hasPage([{ path: '.realizepr/data/notes.txt' }, { path: '.realizepr/data/sub/x.json' }, { path: 'data/x.json' }], config), false);
  assert.equal(hasPage(undefined, config), false);
  assert.equal(hasPage([{ path: '.realizepr/data/a.json.bak' }, { path: '.realizepr/data/a.jsonl' }], config), false);
  assert.equal(hasPage([null, {}, { path: 42 }, { path: ['.realizepr/data/a.json'] }, undefined], config), false);
  assert.equal(hasPage([null, { path: 42 }, { path: '.realizepr/data/a.json' }], config), true);
  assert.equal(hasPage([{ path: 'x.json' }], { projectRoot: '/work/app', dataDir: '/work/app' }), true);
});

test('KB-1: counts and ratio from one gh call, with the period and limit in the query', () => {
  const calls = [];
  const gh = (args, options) => { calls.push({ args, options }); return JSON.stringify([page(1), plain(2), page(3), plain(4)]); };
  const result = collectStats({ config, since: '2026-11-20', limit: 500, gh });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args.slice(0, 3), ['pr', 'list', '--state']);
  assert.ok(calls[0].args.includes('created:>=2026-11-20') && calls[0].args.includes('500') && !calls[0].args.includes('--repo'));
  assert.equal(calls[0].options.cwd, '/work/app');
  assert.deepEqual(result, { since: '2026-11-20', limit: 500, total: 4, withPage: 2, incomplete: false });
  const text = formatStats(result, t);
  assert.match(text, /Pull requests: 4/);
  assert.match(text, /With a review page: 2/);
  assert.match(text, /Share with a review page: 50%/);
  assert.match(text, /nothing was sent anywhere/);
  assert.doesNotMatch(text, /incomplete/);
});

test('a configured defaultRepo is passed to gh', () => {
  const calls = [];
  collectStats({ config: { ...config, defaultRepo: 'acme/app' }, since: '2026-11-20', limit: 10, gh: (args) => { calls.push(args); return '[]'; } });
  assert.deepEqual(calls[0].slice(-2), ['--repo', 'acme/app']);
});

test('the ratio is a whole percent and the text follows the page language', () => {
  const text = formatStats({ since: '2026-11-20', limit: 500, total: 3, withPage: 1, incomplete: false }, tVi);
  assert.match(text, /Tỉ lệ có trang review: 33%/);
  assert.match(text, /không gửi gì đi đâu/);
});

test('KB-2: no PR in the period says there is no data, with no ratio and no division by zero', () => {
  const result = collectStats({ config, since: '2026-11-20', limit: 500, gh: () => '[]' });
  assert.equal(result.total, 0);
  const text = formatStats(result, t);
  assert.match(text, /No pull requests since 2026-11-20: no data/);
  assert.doesNotMatch(text, /%|NaN|Infinity/);
});

test('FR-034: reaching the limit says the result is incomplete and how to narrow the period', () => {
  const list = JSON.stringify([page(1), plain(2), plain(3)]);
  const result = collectStats({ config, since: '2026-11-20', limit: 3, gh: () => list });
  assert.equal(result.incomplete, true);
  assert.match(formatStats(result, t), /Result incomplete: the limit of 3 pull requests was reached\. Narrow the period with a later --since \(now 2026-11-20\) or raise --limit/);
  assert.equal(collectStats({ config, since: '2026-11-20', limit: 4, gh: () => list }).incomplete, false);
});

test('a gh failure or an answer that is not a list stops with a message that says how to fix it', () => {
  assert.throws(() => collectStats({ config, since: '2026-11-20', limit: 5, gh: () => { throw new Error('To get started with GitHub CLI, please run: gh auth login'); } }), /gh auth login/);
  assert.throws(() => collectStats({ config, since: '2026-11-20', limit: 5, gh: () => '{"a":1}' }), /not a list|something else than a list/);
  assert.throws(() => collectStats({ config, since: '2026-11-20', limit: 5, gh: () => 'not json' }), OpenError);
});

// ---- through the real command, with a fake gh on the PATH

function project(list) {
  const dir = makeTempDir('realizepr-stats-');
  fs.writeFileSync(path.join(dir, 'realizepr.config.json'), '{}\n');
  const bin = makeTempDir('realizepr-stats-bin-');
  fs.writeFileSync(path.join(dir, 'answer.json'), JSON.stringify(list));
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\necho "$@" >> "${path.join(bin, 'calls.log')}"\ncat "${path.join(dir, 'answer.json')}"\n`);
  fs.chmodSync(path.join(bin, 'gh'), 0o755);
  return { dir, bin, env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } };
}
const filesIn = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).sort();

test('the command prints the counts, makes one gh call and writes nothing', () => {
  const { dir, bin, env } = project([page(1), plain(2), page(3)]);
  const before = filesIn(dir);
  const result = runHub(['stats'], { cwd: dir, env });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Pull requests: 3/);
  assert.match(result.stdout, /With a review page: 2/);
  assert.match(result.stdout, /67%/);
  const calls = fs.readFileSync(path.join(bin, 'calls.log'), 'utf8').trim().split('\n');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^pr list --state all --search created:>=\d{4}-\d{2}-\d{2} --limit 500 --json number,createdAt,files/);
  assert.deepEqual(filesIn(dir), before);
});

test('--since and --limit reach gh, and a bad value exits 2 without calling gh', () => {
  const { dir, bin, env } = project([]);
  const ok = runHub(['stats', '--since', '2026-12-01', '--limit', '20'], { cwd: dir, env });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /No pull requests since 2026-12-01: no data/);
  assert.match(fs.readFileSync(path.join(bin, 'calls.log'), 'utf8'), /created:>=2026-12-01 --limit 20/);
  const bad = runHub(['stats', '--since', 'soon'], { cwd: dir, env });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--since needs a date/);
  assert.equal(fs.readFileSync(path.join(bin, 'calls.log'), 'utf8').trim().split('\n').length, 1);
});

test('without gh the command stops and says where to get it', () => {
  const dir = makeTempDir('realizepr-stats-');
  fs.writeFileSync(path.join(dir, 'realizepr.config.json'), '{}\n');
  const result = runHub(['stats'], { cwd: dir, env: { PATH: makeTempDir('realizepr-empty-bin-') } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cli\.github\.com/);
});

test('the command prints in the language of the project config', () => {
  const { dir, env } = project([page(1), plain(2)]);
  fs.writeFileSync(path.join(dir, 'realizepr.config.json'), '{ "language": "vi" }\n');
  const result = runHub(['stats'], { cwd: dir, env });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Số pull request: 2/);
  assert.match(result.stdout, /Tỉ lệ có trang review: 50%/);
  assert.doesNotMatch(result.stdout, /Pull requests: 2/);
});

test('with a gh that is not logged in the command stops and says how to log in', () => {
  const dir = makeTempDir('realizepr-stats-');
  fs.writeFileSync(path.join(dir, 'realizepr.config.json'), '{}\n');
  const bin = makeTempDir('realizepr-stats-bin-');
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\necho "To get started with GitHub CLI, please run:  gh auth login" >&2\nexit 4\n');
  fs.chmodSync(path.join(bin, 'gh'), 0o755);
  const result = runHub(['stats'], { cwd: dir, env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /gh auth login/);
});
