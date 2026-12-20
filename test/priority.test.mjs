// Priority scoring (COMP-005, FR-006..FR-009): the documented rules and the code stay the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from './helpers.mjs';
import { SIGNALS, DEFAULT_WEIGHTS, POINTS, LINES_CAP, fileKind } from '../priority.mjs';

const read = (...parts) => fs.readFileSync(path.join(repoRoot, ...parts), 'utf8');

for (const [name, file] of [['English', ['docs', 'PRIORITY.md']], ['Vietnamese', ['docs', 'vi', 'PRIORITY.md']]]) {
  test(`${name} priority doc lists every signal, its default weight and its points`, () => {
    const doc = read(...file);
    for (const signal of SIGNALS) assert.ok(doc.includes('`' + signal + '`'), `signal ${signal}`);
    const example = `"priority": { "weights": { ${SIGNALS.map((signal) => `"${signal}": ${DEFAULT_WEIGHTS[signal]}`).join(', ')} } }`;
    assert.ok(doc.includes(example), 'default weights example');
    assert.ok(doc.includes(`0 ${/ đến /.test(doc) ? 'đến' : 'to'} ${POINTS.lines}`), 'lines points');
    assert.ok(doc.includes(`| ${POINTS.tests} |`) && doc.includes(`| ${POINTS.flag} |`), 'tests and flag points');
    assert.ok(doc.includes(`${LINES_CAP} `), 'lines cap');
    for (const [kind, points] of Object.entries(POINTS.path)) if (points > 0) assert.ok(new RegExp(`\\| ${kind} \\| ${points} \\|`).test(doc), `kind ${kind} ${points}`);
  });
}

test('every kind of file the docs name is told apart', () => {
  const re = /\.test\./;
  const kinds = {
    'src/auth/login.mjs': 'security', 'db/migrations/001_users.sql': 'migration', '.github/workflows/ci.yml': 'config', 'package.json': 'config',
    'src/app.mjs': 'source', 'test/app.test.mjs': 'test', 'README.md': 'docs', 'package-lock.json': 'generated', 'logo.png': 'other',
  };
  for (const [file, kind] of Object.entries(kinds)) assert.equal(fileKind(file, re), kind, file);
});

// ---- FR-006: automatic scoring ----
import { scoreFiles, rankFiles, allScoresEqual, resolveWeights } from '../priority.mjs';

const TEST_RE = /\.test\./;
const file = (filePath, add = 10, lines = []) => ({ path: filePath, add, del: 0, lines });
const score = (files, extra = {}) => scoreFiles({ files, testRe: TEST_RE, ...extra });
const byPath = (scored) => Object.fromEntries(scored.map((entry) => [entry.path, entry]));
const signalsOf = (entry) => entry.reasons.map((reason) => reason.signal);

test('KB-1: a migration ranks above a test file, with a reason', () => {
  const ranked = rankFiles(score([file('test/users.test.mjs', 30), file('db/migrations/001_users.sql', 30)]));
  assert.deepEqual(ranked.map((entry) => entry.path), ['db/migrations/001_users.sql', 'test/users.test.mjs']);
  assert.ok(ranked[0].score > ranked[1].score);
  assert.ok(ranked[0].reasons.some((reason) => reason.key === 'prio.r.path.migration'));
});

test('more changed lines score higher, capped at 400 lines', () => {
  const scored = byPath(score([file('src/a1.mjs', 10), file('src/b1.mjs', 200), file('src/c1.mjs', 400), file('src/d1.mjs', 5000)]));
  assert.ok(scored['src/a1.mjs'].score < scored['src/b1.mjs'].score && scored['src/b1.mjs'].score < scored['src/c1.mjs'].score);
  assert.equal(scored['src/c1.mjs'].score, scored['src/d1.mjs'].score);
});

test('a source file without its companion test scores higher than the same file with the test changed', () => {
  const without = byPath(score([file('src/billing.mjs')]))['src/billing.mjs'];
  const withTest = byPath(score([file('src/billing.mjs'), file('test/billing.test.mjs')]))['src/billing.mjs'];
  assert.ok(without.score > withTest.score);
  assert.ok(signalsOf(without).includes('tests') && !signalsOf(withTest).includes('tests'));
});

test('a file that other changed files import scores higher (JavaScript and Python), unresolved imports give nothing', () => {
  const scored = byPath(score([
    file('src/core.mjs'), file('src/a.mjs', 5, ['+import { x } from "./core.mjs"']), file('src/b.mjs', 5, [' const y = require("./core")']),
    file('src/other.mjs', 5, ['+import fs from "node:fs"', '+import z from "./missing.mjs"', '-import { x } from "./other.mjs"']),
    file('app/util.py'), file('app/main.py', 5, ['+from .util import helper']),
  ]));
  assert.equal(scored['src/core.mjs'].reasons.find((reason) => reason.signal === 'imports').vars.n, 2);
  assert.ok(!signalsOf(scored['src/other.mjs']).includes('imports'));
  assert.ok(signalsOf(scored['app/util.py']).includes('imports'));
  assert.ok(!signalsOf(scored['src/a.mjs']).includes('imports'), 'importing is not being imported');
});

test('an unknown file kind is scored from the remaining signals without an error', () => {
  const entry = score([file('assets/logo.bin', 3)])[0];
  assert.equal(entry.kind, 'other');
  assert.deepEqual(signalsOf(entry), ['lines']);
});

test('reasons name only the signals that gave points, biggest first', () => {
  const entry = score([file('src/auth/login.mjs', 100)])[0];
  assert.deepEqual(entry.reasons.map((reason) => reason.signal), ['path', 'tests', 'lines']);
  assert.ok(entry.reasons.every((reason, index, list) => index === 0 || list[index - 1].points >= reason.points));
});

test('equal scores are ordered by path, the same in every build; allScoresEqual tells them apart', () => {
  const files = [file('src/z.mjs', 4), file('src/m.mjs', 4), file('src/a.mjs', 4)];
  const ranked = rankFiles(score(files));
  assert.deepEqual(ranked.map((entry) => entry.path), ['src/a.mjs', 'src/m.mjs', 'src/z.mjs']);
  assert.deepEqual(rankFiles(score([...files].reverse())).map((entry) => entry.path), ranked.map((entry) => entry.path));
  assert.equal(allScoresEqual(score(files)), true);
  assert.equal(allScoresEqual(score([file('src/a.mjs', 4), file('src/b.mjs', 40)])), false);
  assert.equal(allScoresEqual(score([])), false);
});

test('a weight of 0 turns a signal off and removes it from the reasons; a bigger weight scales it', () => {
  const base = score([file('src/auth/login.mjs', 100)])[0];
  const noPath = scoreFiles({ files: [file('src/auth/login.mjs', 100)], testRe: TEST_RE, weights: resolveWeights({ path: 0 }) })[0];
  assert.ok(!signalsOf(noPath).includes('path') && noPath.score === base.score - 40);
  const doubled = scoreFiles({ files: [file('src/auth/login.mjs', 100)], testRe: TEST_RE, weights: resolveWeights({ tests: 2 }) })[0];
  assert.equal(doubled.score, base.score + 15);
});

// ---- FR-007: author flag ----
import { collectFlags } from '../priority.mjs';
import { checkReviewFile } from '../schema.mjs';

const globMatch = (filePath, pattern) => new RegExp('^' + pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(filePath);

test('KB-2: a flagged file ranks higher than without the flag, and the reason names the author as the source', () => {
  const files = [file('src/a.mjs', 10), file('src/b.mjs', 10)];
  const flags = collectFlags([{ files: [{ match: 'src/b.mjs', flag: 'Rounding changed' }] }], files.map((f) => f.path), globMatch);
  const ranked = rankFiles(score(files, { flags }));
  assert.equal(ranked[0].path, 'src/b.mjs');
  assert.ok(ranked[0].score > score(files)[1].score);
  const reason = ranked[0].reasons.find((r) => r.signal === 'flag');
  assert.deepEqual({ key: reason.key, source: reason.source, text: reason.vars.text }, { key: 'prio.r.flag', source: 'author', text: 'Rounding changed' });
  assert.ok(!ranked[1].reasons.some((r) => r.signal === 'flag'));
});

test('flags cover globs, join several flags of one file, and ignore empty or non-text flags and plain string entries', () => {
  const paths = ['src/a.mjs', 'src/b.mjs', 'docs/x.md'];
  const flags = collectFlags([
    { files: [{ match: 'src/*.mjs', flag: 'first' }, 'docs/x.md', { match: 'docs/x.md', flag: '   ' }, { match: 'docs/x.md', flag: 5 }] },
    { files: [{ match: 'src/a.mjs', flag: 'second' }] },
  ], paths, globMatch);
  assert.deepEqual([...flags], [['src/a.mjs', 'first; second'], ['src/b.mjs', 'first']]);
  assert.equal(collectFlags(undefined, paths, globMatch).size, 0);
});

test('a flag lifts a file but the weight can turn it off', () => {
  const files = [file('src/a.mjs', 10), file('src/b.mjs', 10)];
  const flags = new Map([['src/b.mjs', 'x']]);
  const off = scoreFiles({ files, testRe: TEST_RE, flags, weights: resolveWeights({ flag: 0 }) });
  assert.equal(off[0].score, off[1].score);
  assert.ok(!signalsOf(off[1]).includes('flag'));
});

test('the schema accepts a text flag, rejects another type, and old review files without flags stay valid', () => {
  const base = { repo: 'a/b', pr: 1, decisions: [{ title: 't', why: 'w', files: [{ match: 'src/a.mjs', what: 'x', flag: 'look here' }] }] };
  assert.equal(checkReviewFile(base, 'x.json'), 1);
  assert.throws(() => checkReviewFile({ ...base, decisions: [{ title: 't', why: 'w', files: [{ match: 'src/a.mjs', flag: 7 }] }] }, 'x.json'), /decisions\[0\]\.files\[0\] does not match/);
  assert.equal(checkReviewFile({ repo: 'a/b', pr: 1, decisions: [{ title: 't', why: 'w', files: ['src/a.mjs', { match: 'b', what: 'y' }] }] }, 'old.json'), 1);
});

// ---- FR-009: weights in the config ----
import { loadConfig } from '../config.mjs';
import { runHub, makeTempDir, makeTempGitRepo } from './helpers.mjs';

const projectWith = (priority) => {
  const dir = makeTempGitRepo();
  fs.writeFileSync(path.join(dir, 'realizepr.config.json'), JSON.stringify(priority === undefined ? {} : { priority }));
  return dir;
};

test('without a config entry every weight is its documented default', () => {
  assert.deepEqual(loadConfig(projectWith()).priority.weights, DEFAULT_WEIGHTS);
  assert.deepEqual(loadConfig(projectWith({})).priority.weights, DEFAULT_WEIGHTS);
});

test('a project can set some weights; the others keep their defaults', () => {
  assert.deepEqual(loadConfig(projectWith({ weights: { imports: 0, flag: 2.5 } })).priority.weights, { ...DEFAULT_WEIGHTS, imports: 0, flag: 2.5 });
});

test('a wrong weight stops with the name of the field', () => {
  for (const [weights, field] of [[{ lines: -1 }, 'priority.weights.lines'], [{ path: '2' }, 'priority.weights.path'], [{ tests: null }, 'priority.weights.tests'], [{ imports: Infinity }, 'priority.weights.imports'], [{ speed: 1 }, 'priority.weights.speed']]) {
    assert.throws(() => resolveWeights(weights), new RegExp(field.replaceAll('.', '\\.')));
  }
  assert.throws(() => resolveWeights([1]), /priority\.weights must be an object/);
});

test('the build command prints the message for a bad weight instead of a stack trace', () => {
  const dir = projectWith({ weights: { lines: -1 } });
  const result = runHub(['build'], { cwd: dir });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /priority\.weights\.lines must be a number >= 0/);
  assert.ok(!result.stderr.includes('    at '), 'no stack trace');
});

test('the example config and the docs show the weights', () => {
  assert.deepEqual(JSON.parse(read('realizepr.config.example.json')).priority.weights, DEFAULT_WEIGHTS);
});

test('scoring 200 files with imports among them stays well under a second', () => {
  const files = Array.from({ length: 200 }, (_, i) => file(`src/m${i}.mjs`, 5 + (i % 30), [`+import { x } from "./m${(i + 1) % 200}.mjs"`]));
  const started = Date.now();
  const scored = score(files);
  assert.equal(scored.length, 200);
  assert.ok(Date.now() - started < 1000);
  assert.ok(scored.every((entry) => signalsOf(entry).includes('imports')), 'a ring of imports: each file is imported once');
});

// ---- review round 1: precise behaviour of the import, test and flag signals ----

test('a deleted import line does not count, and a file importing itself is not imported by itself', () => {
  const deleted = byPath(score([file('src/a.mjs', 5, ['-import { x } from "./b.mjs"']), file('src/b.mjs')]));
  assert.ok(!signalsOf(deleted['src/b.mjs']).includes('imports'));
  const self = byPath(score([file('src/a.mjs', 5, ['+import "./a.mjs"'])]));
  assert.ok(!signalsOf(self['src/a.mjs']).includes('imports'));
});

test('removed lines count as changed lines', () => {
  const removed = score([{ path: 'src/a.mjs', add: 0, del: 400, lines: [] }])[0];
  assert.equal(removed.reasons.find((reason) => reason.signal === 'lines').points, 20);
});

test('only a test that is about the file counts as its companion; names match as whole words', () => {
  const unrelated = byPath(score([file('src/billing.mjs'), file('test/shipping.test.mjs')]));
  assert.ok(signalsOf(unrelated['src/billing.mjs']).includes('tests'));
  const lookalike = byPath(score([file('src/auth.mjs'), file('test/oauth.test.mjs'), file('src/app.mjs'), file('test/app-config.test.mjs')]));
  assert.ok(signalsOf(lookalike['src/auth.mjs']).includes('tests'), 'oauth.test is not auth.test');
  assert.ok(!signalsOf(lookalike['src/app.mjs']).includes('tests'), 'app-config.test names app as a word');
  assert.ok(!signalsOf(byPath(score([file('src/billing.mjs'), file('test/billing.spec.mjs')], { testRe: /\.spec\./ }))['src/billing.mjs']).includes('tests'));
});

test('a migration without a changed test is told apart from one with its test', () => {
  const alone = score([file('db/migrations/001_users.sql')])[0];
  assert.ok(signalsOf(alone).includes('tests'));
  assert.ok(!signalsOf(score([file('db/migrations/001_users.sql'), file('test/001_users.test.mjs')])[0]).includes('tests'));
});

test('flagged is true only when the flag actually added points', () => {
  const files = [file('src/a.mjs')];
  const flags = new Map([['src/a.mjs', 'look']]);
  assert.equal(scoreFiles({ files, flags, testRe: TEST_RE })[0].flagged, true);
  assert.equal(scoreFiles({ files, flags, testRe: TEST_RE, weights: resolveWeights({ flag: 0 }) })[0].flagged, false);
  assert.equal(score(files)[0].flagged, false);
});

test('import lookup applies to JavaScript, TypeScript and Python files only, whatever the case of the extension', () => {
  const css = byPath(score([file('src/a.css', 3, ['+@import "./b.mjs"']), file('src/b.mjs')]));
  assert.ok(!signalsOf(css['src/b.mjs']).includes('imports'));
  const upper = byPath(score([file('app/util.py'), file('app/MAIN.PY', 3, ['+from .util import helper'])]));
  assert.ok(signalsOf(upper['app/util.py']).includes('imports'));
  const ts = byPath(score([file('src/lib.ts'), file('src/view.tsx', 3, ['+import { a } from "./lib"'])]));
  assert.ok(signalsOf(ts['src/lib.ts']).includes('imports'));
});

test('Python relative imports find the modules named in the import, not only the module path', () => {
  const scored = byPath(score([
    file('p/util.py'), file('p/sub/x.py'), file('p/sub/y.py'), file('p/other.py'),
    file('p/main.py', 3, ['+from . import util', '+from .sub import (x as ex,', '+from .sub import y']),
  ]));
  assert.ok(signalsOf(scored['p/util.py']).includes('imports'), 'from . import util');
  assert.ok(signalsOf(scored['p/sub/x.py']).includes('imports'), 'from .sub import x as ex');
  assert.ok(signalsOf(scored['p/sub/y.py']).includes('imports'), 'from .sub import y');
  assert.ok(!signalsOf(scored['p/other.py']).includes('imports'));
});

test('author.mjs is not a security file, auth.mjs is', () => {
  assert.equal(fileKind('src/author.mjs', TEST_RE), 'source');
  assert.equal(fileKind('src/auth.mjs', TEST_RE), 'security');
});

test('a priority setting of the wrong type or with an unknown key stops with its name', () => {
  for (const [priority, message] of [['x', /priority must be an object/], [null, /priority must be an object/], [{ weight: {} }, /priority\.weight is not a setting/]]) {
    assert.throws(() => loadConfig(projectWith(priority)), message);
  }
});

// ---- review round 2 ----

test('Python relative imports at the repository root resolve, with and without a package name', () => {
  const scored = byPath(score([file('util.py'), file('pkg/__init__.py'), file('main.py', 3, ['+from . import util', '+from pkg import x']), file('app.py', 3, ['+from .util import helper'])]));
  assert.ok(signalsOf(scored['util.py']).includes('imports'));
  assert.equal(scored['util.py'].reasons.find((reason) => reason.signal === 'imports').vars.n, 2, 'main.py and app.py');
});

test('authorize and authorization are security files, author and authors are not', () => {
  for (const name of ['src/authorize.mjs', 'src/authorization.mjs', 'src/auth/index.mjs', 'src/authenticate.mjs']) assert.equal(fileKind(name, TEST_RE), 'security', name);
  for (const name of ['src/author.mjs', 'src/authors.mjs']) assert.equal(fileKind(name, TEST_RE), 'source', name);
});

test('a root package __init__.py is imported by `from . import x` in a root module', () => {
  const scored = byPath(score([file('__init__.py'), file('main.py', 3, ['+from . import util'])]));
  assert.ok(signalsOf(scored['__init__.py']).includes('imports'));
});
