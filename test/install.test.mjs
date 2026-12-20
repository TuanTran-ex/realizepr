// The install command (FR-016..FR-021, NFR-003): list first, one confirmation, only listed files, update, uninstall.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runHub, makeTempDir } from './helpers.mjs';
import { stampText, readStamp, decideOwned, sha } from '../install.mjs';

const repo = () => { const dir = makeTempDir('realizepr-install-'); execFileSync('git', ['init', '-q', dir]); return dir; };
const read = (dir, file) => fs.readFileSync(path.join(dir, file), 'utf8');
const write = (dir, file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
const tree = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  if (entry.name === '.git') return [];
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? tree(full, base) : [path.relative(base, full).split(path.sep).join('/')];
}).sort();
const snapshot = (dir) => Object.fromEntries(tree(dir).map((file) => [file, read(dir, file)]));
const WORKFLOW = '.github/workflows/realizepr.yml';
const SKILL = '.claude/skills/realizepr-review-page/SKILL.md';

// a PATH with git only, so gh is "not installed"; with a fake gh that fails `auth status`, so it is "not logged in"
function pathWith({ gh }) {
  const bin = makeTempDir('realizepr-bin-');
  fs.symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), path.join(bin, 'git'));
  if (gh) { fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\n[ "$1" = auth ] && exit 1\nexit 0\n`); fs.chmodSync(path.join(bin, 'gh'), 0o755); }
  return bin;
}

test('FR-016: the default command lists the files, asks once, and writes only the listed files', () => {
  const dir = repo();
  const result = runHub(['init'], { cwd: dir, input: 'y\n' });
  assert.equal(result.status, 0, result.stderr);
  const files = tree(dir);
  assert.ok(files.includes('realizepr.config.json') && files.includes(WORKFLOW) && files.includes(SKILL) && files.includes('AGENTS.md'));
  // the list comes before "Done", and every written file is in it
  assert.ok(result.stdout.indexOf('realizepr will write these files') < result.stdout.indexOf('Done:'));
  for (const file of files) assert.ok(result.stdout.includes(file), `${file} is not in the list`);
  assert.match(result.stdout, /Write these files\?|hooks run on the machine/);
});

test('FR-016: the list names the hook note before anything is written', () => {
  const dir = repo();
  const result = runHub(['init'], { cwd: dir, input: 'n\n' });
  assert.match(result.stdout, /workflows and hooks run on the machine of everyone/);
  assert.deepEqual(tree(dir), []);
});

test('FR-016: --yes asks nothing and writes the same files', () => {
  const asked = repo(), scripted = repo();
  runHub(['init'], { cwd: asked, input: 'yes\n' });
  const result = runHub(['init', '--yes'], { cwd: scripted });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(tree(scripted), tree(asked));
});

test('FR-017: declining writes nothing and says so in the page language', () => {
  for (const [args, text] of [[[], 'Nothing was changed.'], [['--language', 'vi'], 'Chưa thay đổi gì']]) {
    const dir = repo();
    const result = runHub(['init', ...args], { cwd: dir, input: 'n\n' });
    assert.equal(result.status, 0);
    assert.ok(result.stdout.includes(text), result.stdout);
    assert.deepEqual(tree(dir), []);
  }
});

test('FR-017: no answer and no --yes writes nothing and says how to script it', () => {
  const dir = repo();
  const result = runHub(['init'], { cwd: dir, input: '' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No answer was given/);
  assert.deepEqual(tree(dir), []);
});

test('FR-017: outside a git repository nothing is written', () => {
  const dir = makeTempDir('realizepr-nogit-');
  const result = runHub(['init', '--yes'], { cwd: dir });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /not inside a git repository/);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(runHub(['uninstall', '--yes'], { cwd: dir }).status, 2);
});

test('FR-018: without gh the config and agent parts are installed and the missing part is named', () => {
  for (const [gh, pattern] of [[false, /GitHub CLI \(gh\) is not installed.*cli\.github\.com/s], [true, /not logged in.*gh auth login/s]]) {
    const dir = repo();
    const result = runHub(['init', '--yes'], { cwd: dir, env: { PATH: pathWith({ gh }) } });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, pattern);
    assert.match(result.stdout, /realizepr open/);
    assert.ok(tree(dir).includes('realizepr.config.json') && tree(dir).includes(SKILL));
  }
});

test('FR-021: the privacy note comes after install, in the page language', () => {
  const english = runHub(['init', '--yes'], { cwd: repo() });
  assert.match(english.stdout, /Privacy: when you use chat, the code of the pull request .* is sent to the AI you choose.*"enabled": false/s);
  const vietnamese = runHub(['init', '--yes', '--language', 'vi'], { cwd: repo() });
  assert.match(vietnamese.stdout, /Quyền riêng tư: .*AI bạn chọn.*"enabled": false/s);
});

test('FR-019: one part alone adds only its files (plus the config)', () => {
  const ci = repo();
  assert.equal(runHub(['init', '--ci', '--yes'], { cwd: ci }).status, 0);
  assert.ok(tree(ci).includes(WORKFLOW));
  assert.ok(!tree(ci).some((file) => file.startsWith('.claude') || file.startsWith('.agents') || file === 'AGENTS.md'));
  const agent = repo();
  assert.equal(runHub(['init', '--agent', '--yes'], { cwd: agent }).status, 0);
  assert.ok(!tree(agent).includes(WORKFLOW));
  assert.ok(tree(agent).includes(SKILL));
});

test('FR-019: a second run changes nothing and says so', () => {
  const dir = repo();
  runHub(['init', '--yes'], { cwd: dir });
  const before = snapshot(dir);
  const result = runHub(['init', '--yes'], { cwd: dir });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Already installed and up to date/);
  assert.deepEqual(snapshot(dir), before);
});

test('FR-019: an edited workflow is kept and the difference is listed', () => {
  const dir = repo();
  runHub(['init', '--yes'], { cwd: dir });
  const edited = read(dir, WORKFLOW).replace('node-version: 22', 'node-version: 24') + '# our own note\n';
  write(dir, WORKFLOW, edited);
  const result = runHub(['init', '--yes'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(dir, WORKFLOW), edited);
  assert.match(result.stdout, /keep\s+\.github\/workflows\/realizepr\.yml\s+\(you edited it, so it stays; it differs from realizepr's version by \+\d+ -\d+ lines\)/);
});

test('FR-019: an untouched older workflow is updated to the current one', () => {
  const dir = repo();
  runHub(['init', '--yes'], { cwd: dir });
  const current = read(dir, WORKFLOW);
  const older = stampText(readStamp(current).body.replace(/realizepr@[\w.-]+/, 'realizepr@0.0.1'));
  write(dir, WORKFLOW, older);
  const result = runHub(['init', '--yes'], { cwd: dir });
  assert.match(result.stdout, /update\s+\.github\/workflows\/realizepr\.yml\s+\(\+1 -1\)/);
  assert.equal(read(dir, WORKFLOW), current);
});

test('FR-019: edited skill files are kept; the AGENTS.md block and hook entries are updated without touching the rest', () => {
  const dir = repo();
  write(dir, 'AGENTS.md', '# Ours\nkeep this\n');
  write(dir, '.claude/settings.json', JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }, null, 2) + '\n');
  runHub(['init', '--agent', '--yes'], { cwd: dir });
  assert.ok(read(dir, 'AGENTS.md').startsWith('# Ours\nkeep this\n'));
  assert.deepEqual(JSON.parse(read(dir, '.claude/settings.json')).permissions, { allow: ['Bash(ls)'] });
  write(dir, SKILL, read(dir, SKILL) + '\nOur team rule.\n');
  const result = runHub(['init', '--agent', '--yes'], { cwd: dir });
  assert.match(result.stdout, /keep\s+\.claude\/skills\/realizepr-review-page\/SKILL\.md\s+\(you edited it, so it stays/);
  assert.ok(read(dir, SKILL).endsWith('Our team rule.\n'));
});

test('markers: a stamped file is ours until its text changes; a file without a marker is ours only if it equals the tool text', () => {
  const body = '---\nname: x\n---\nhello\n';
  const stamped = stampText(body, 'html');
  assert.ok(stamped.startsWith('---\nname: x\n---\n<!-- realizepr:managed sha256='));
  assert.equal(readStamp(stamped).body, body);
  assert.equal(decideOwned({ file: 'a', current: null, body, style: 'html' }).status, 'new');
  assert.equal(decideOwned({ file: 'a', current: stamped, body, style: 'html' }).status, 'same');
  assert.equal(decideOwned({ file: 'a', current: stamped, body: body + 'more\n', style: 'html' }).status, 'update');
  assert.equal(decideOwned({ file: 'a', current: stamped.replace('hello', 'bye'), body, style: 'html' }).status, 'kept');
  assert.equal(decideOwned({ file: 'a', current: body, body, style: 'html' }).status, 'update');
  assert.equal(decideOwned({ file: 'a', current: 'other\n', body, style: 'html' }).status, 'kept');
  assert.equal(sha('a').length, 12);
});

// ---- uninstall (FR-020)

const everything = (dir) => Object.values(snapshot(dir)).join('\n');

test('FR-020: uninstall removes every file, hook and block of the tool and nothing else', () => {
  const dir = repo();
  write(dir, 'README.md', '# project\n');
  write(dir, 'AGENTS.md', '# Ours\nkeep this\n');
  write(dir, '.claude/settings.json', JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'lint' }] }] } }, null, 2) + '\n');
  runHub(['init', '--yes'], { cwd: dir });
  write(dir, '.realizepr/data/acme-app-1.json', '{"repo":"acme/app","pr":1}\n');
  const before = snapshot(dir);
  const result = runHub(['uninstall'], { cwd: dir, input: 'y\n' });
  assert.equal(result.status, 0, result.stderr);
  const after = snapshot(dir);
  for (const gone of [WORKFLOW, SKILL, '.agents/skills/realizepr-review-page/SKILL.md', '.codex/hooks.json', '.github/hooks/realizepr.json']) assert.ok(!(gone in after), gone);
  assert.ok(!everything(dir).includes('realizepr agent-hook') && !everything(dir).includes('realizepr:start'), 'a hook or block is left behind');
  assert.equal(after['README.md'], before['README.md']);
  assert.equal(after['AGENTS.md'], '# Ours\nkeep this\n');
  assert.deepEqual(JSON.parse(after['.claude/settings.json']), { permissions: { allow: ['Bash(ls)'] }, hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'lint' }] }] } });
  // the config and the review data are the person's: they stay, and the output says so
  assert.ok('realizepr.config.json' in after && '.realizepr/data/acme-app-1.json' in after);
  assert.match(result.stdout, /Your config, review data and anything else not listed here stay/);
  for (const file of Object.keys(after)) assert.ok(file in before, `${file} appeared`);
});

test('FR-020: a settings file that held only our hook is removed with it, and so is an AGENTS.md that held only our block', () => {
  const dir = repo();
  runHub(['init', '--yes'], { cwd: dir });
  assert.equal(runHub(['uninstall', '--yes'], { cwd: dir }).status, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.claude/settings.json')) && !fs.existsSync(path.join(dir, 'AGENTS.md')));
  assert.ok(!fs.existsSync(path.join(dir, '.claude/skills')) || fs.readdirSync(path.join(dir, '.claude/skills')).length === 0);
});

test('FR-020: the list comes first and declining changes nothing', () => {
  const dir = repo();
  runHub(['init', '--yes'], { cwd: dir });
  const before = snapshot(dir);
  const result = runHub(['uninstall'], { cwd: dir, input: 'n\n' });
  assert.match(result.stdout, /realizepr will remove:[\s\S]*remove\s+\.github\/workflows\/realizepr\.yml/);
  assert.match(result.stdout, /Nothing was changed/);
  assert.deepEqual(snapshot(dir), before);
  const silent = runHub(['uninstall'], { cwd: dir, input: '' });
  assert.equal(silent.status, 1);
  assert.deepEqual(snapshot(dir), before);
});

test('FR-020: a part that is not installed is skipped and named', () => {
  const dir = repo();
  runHub(['init', '--ci', '--yes'], { cwd: dir });
  const result = runHub(['uninstall', '--yes'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /agent files: not installed/);
  assert.ok(!tree(dir).includes(WORKFLOW));
  const again = runHub(['uninstall', '--yes'], { cwd: dir });
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Nothing of realizepr is installed here/);
});

test('FR-020: --ci removes only the workflow', () => {
  const dir = repo();
  runHub(['init', '--yes'], { cwd: dir });
  assert.equal(runHub(['uninstall', '--ci', '--yes'], { cwd: dir }).status, 0);
  assert.ok(!tree(dir).includes(WORKFLOW) && tree(dir).includes(SKILL));
});

test('FR-020: a file you edited stays unless you ask for it with --remove-edited', () => {
  const dir = repo();
  runHub(['init', '--yes'], { cwd: dir });
  write(dir, WORKFLOW, read(dir, WORKFLOW) + '# ours\n');
  const result = runHub(['uninstall', '--yes'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /keep\s+\.github\/workflows\/realizepr\.yml\s+\(you edited it, so it stays\)/);
  assert.ok(tree(dir).includes(WORKFLOW));
  assert.equal(runHub(['uninstall', '--yes', '--remove-edited'], { cwd: dir }).status, 0);
  assert.ok(!tree(dir).includes(WORKFLOW));
});

test('FR-020: a settings file that cannot be read is named, not overwritten', () => {
  const dir = repo();
  runHub(['init', '--agent', '--yes'], { cwd: dir });
  write(dir, '.claude/settings.json', '{ not json realizepr agent-hook');
  const result = runHub(['uninstall', '--yes'], { cwd: dir });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\.claude\/settings\.json: not valid JSON/);
  assert.equal(read(dir, '.claude/settings.json'), '{ not json realizepr agent-hook');
});

test('init --config-only needs no git repository and writes no workflow, hook or agent file', () => {
  const dir = makeTempDir('realizepr-config-only-');
  const result = runHub(['init', '--config-only'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(tree(dir), ['.realizepr/.gitignore', '.realizepr/example-pr.json', 'realizepr.config.json']);
});

test('FR-019: an edited Copilot hook file is kept and the list shows a real difference', () => {
  const dir = repo();
  runHub(['init', '--yes'], { cwd: dir });
  const edited = JSON.stringify({ ...JSON.parse(read(dir, '.github/hooks/realizepr.json')), note: 'ours' }, null, 2) + '\n';
  write(dir, '.github/hooks/realizepr.json', edited);
  const result = runHub(['init', '--yes'], { cwd: dir });
  assert.equal(read(dir, '.github/hooks/realizepr.json'), edited);
  const line = result.stdout.split('\n').find((text) => text.includes('keep') && text.includes('.github/hooks/realizepr.json'));
  assert.ok(line, result.stdout);
  assert.doesNotMatch(line, /\+0 -0/);
  assert.match(line, /\+[1-9]\d* -\d+ lines|\+\d+ -[1-9]\d* lines/);
});

test('FR-020: an edited skill file and an edited Copilot hook file stay on uninstall and the list says so', () => {
  const dir = repo();
  runHub(['init', '--yes'], { cwd: dir });
  write(dir, SKILL, read(dir, SKILL) + '\nOur rule.\n');
  write(dir, '.github/hooks/realizepr.json', '{"mine": true}\n');
  const result = runHub(['uninstall', '--yes'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /keep\s+\.claude\/skills\/realizepr-review-page\/SKILL\.md\s+\(you edited it, so it stays\)/);
  assert.match(result.stdout, /keep\s+\.github\/hooks\/realizepr\.json\s+\(you edited it, so it stays\)/);
  assert.ok(read(dir, SKILL).endsWith('Our rule.\n'));
  assert.equal(read(dir, '.github/hooks/realizepr.json'), '{"mine": true}\n');
  assert.ok(!tree(dir).includes(WORKFLOW));
  assert.equal(runHub(['uninstall', '--yes', '--remove-edited'], { cwd: dir }).status, 0);
  assert.ok(!tree(dir).includes(SKILL) && !tree(dir).includes('.github/hooks/realizepr.json'));
});

test('FR-020: another hook that shares an entry with ours stays; an entry of ours alone goes', () => {
  const dir = repo();
  write(dir, '.claude/settings.json', JSON.stringify({ hooks: { PostToolUse: [
    { matcher: 'Bash', hooks: [{ type: 'command', command: 'realizepr agent-hook' }, { type: 'command', command: 'lint --fast' }] },
    { matcher: 'Bash', hooks: [{ type: 'command', command: 'command -v realizepr >/dev/null 2>&1 && realizepr agent-hook || true' }] },
  ] } }, null, 2) + '\n');
  const result = runHub(['uninstall', '--agent', '--yes'], { cwd: dir });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(read(dir, '.claude/settings.json')), { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'lint --fast' }] }] } });
});

test('FR-020: a workflow from before the markers is removed when it is the tool\'s own text, kept when edited', () => {
  const dir = repo();
  runHub(['init', '--ci', '--yes'], { cwd: dir });
  const plain = readStamp(read(dir, WORKFLOW)).body;
  write(dir, WORKFLOW, plain);
  assert.equal(runHub(['uninstall', '--ci', '--yes'], { cwd: dir }).status, 0);
  assert.ok(!tree(dir).includes(WORKFLOW));
  write(dir, WORKFLOW, plain + '# ours\n');
  const kept = runHub(['uninstall', '--ci', '--yes'], { cwd: dir });
  assert.equal(kept.status, 0, kept.stderr);
  assert.match(kept.stdout, /keep\s+\.github\/workflows\/realizepr\.yml/);
  assert.ok(tree(dir).includes(WORKFLOW));
});
