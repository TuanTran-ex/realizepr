// Install, update and uninstall plumbing (FR-016..FR-021, ADR-002). A plan is a list of changes; nothing is written
// until the person confirms. Content the tool wrote carries a marker with the hash of its original text, so a rerun can
// tell it from content the person edited (FR-019).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { IGNORED_LOCAL } from './chat.mjs';

export const MARKER = 'realizepr:managed';
const STAMP_LINE = /^(?:# |<!-- )realizepr:managed sha256=([0-9a-f]{12})(?: -->)?(?:\r?\n|$)/m;

export const sha = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12);

// style 'hash': a "#" comment on top (YAML); style 'html': an HTML comment after the front matter (Markdown)
export function stampText(body, style = 'hash') {
  const hash = sha(body);
  if (style === 'html') {
    const line = `<!-- ${MARKER} sha256=${hash} -->\n`;
    const frontMatter = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(body);
    return frontMatter ? body.slice(0, frontMatter[0].length) + line + body.slice(frontMatter[0].length) : line + body;
  }
  return `# ${MARKER} sha256=${hash}\n${body}`;
}

// { hash, body } with the marker line taken out, or null when there is no marker
export function readStamp(text) {
  const match = STAMP_LINE.exec(text);
  return match ? { hash: match[1], body: text.slice(0, match.index) + text.slice(match.index + match[0].length) } : null;
}

// lines added and removed going from `from` to `to` (as sets of lines: good enough to show how far a file moved)
export function lineDiff(from, to) {
  const count = (text) => { const map = new Map(); for (const line of text.split(/\r?\n/)) map.set(line, (map.get(line) ?? 0) + 1); return map; };
  const before = count(from), after = count(to);
  let added = 0, removed = 0;
  for (const [line, times] of after) added += Math.max(0, times - (before.get(line) ?? 0));
  for (const [line, times] of before) removed += Math.max(0, times - (after.get(line) ?? 0));
  return { added, removed };
}

// What to do with a file the tool owns: new, same, update (the person did not touch it) or kept (the person edited it).
// A file without a marker counts as edited unless it equals the tool's own text (an older install).
export function decideOwned({ file, current, body, style = 'hash' }) {
  const stamped = stampText(body, style);
  if (current === null) return { file, status: 'new', text: stamped };
  const stamp = readStamp(current);
  const untouched = stamp ? sha(stamp.body) === stamp.hash : current === body;
  if (!untouched) return { file, status: 'kept', text: current, diff: lineDiff(body, stamp ? stamp.body : current) };
  if (current === stamped) return { file, status: 'same', text: current };
  return { file, status: 'update', text: stamped, diff: lineDiff(stamp ? stamp.body : current, body) };
}

export function readIfExists(projectRoot, file) {
  const full = path.join(projectRoot, file);
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
}

export function isGitRepository(dir) {
  try { return execFileSync('git', ['-C', dir, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'true'; }
  catch { return false; }
}

// The local ignore file of .realizepr/ (NFR-014): the three local kinds must never be committed.
export function planLocalIgnore(projectRoot) {
  const file = '.realizepr/.gitignore';
  const current = readIfExists(projectRoot, file);
  const have = new Set((current ?? '').split(/\r?\n/).map((line) => line.trim()));
  const missing = IGNORED_LOCAL.filter((line) => !have.has(line));
  if (!missing.length) return { file, status: 'same', text: current };
  const base = current ?? '';
  return { file, status: current === null ? 'new' : 'update', text: `${base}${base && !base.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`, shared: true };
}

const WRITE = new Set(['new', 'update', 'edit']);

// Writes the changes of a plan. Only paths named in the plan are touched.
export function applyChanges(projectRoot, changes, { dataDir } = {}) {
  if (dataDir) fs.mkdirSync(dataDir, { recursive: true });
  for (const change of changes) {
    const full = path.join(projectRoot, change.file);
    if (WRITE.has(change.status)) {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, change.text);
    } else if (change.status === 'remove') {
      fs.rmSync(full, { force: true });
      try { fs.rmdirSync(path.dirname(full)); } catch { /* not empty: it holds other files, which stay */ }
    }
  }
}

export const willWrite = (changes) => changes.filter((change) => WRITE.has(change.status) || change.status === 'remove');

// One confirmation. `answer` comes from the person: a line from the terminal, or the first line of piped input.
export async function askConfirmation(question) {
  if (process.stdin.isTTY) {
    const { createInterface } = await import('node:readline/promises');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try { const typed = await rl.question(`${question} [y/N] `); return { given: true, yes: /^\s*(y|yes|c|co|có)\s*$/i.test(typed) }; } finally { rl.close(); }
  }
  let text = '';
  try { for await (const chunk of process.stdin) text += chunk; } catch { /* closed: no answer */ }
  const answer = text.split(/\r?\n/)[0] ?? '';
  return { given: answer.trim() !== '', yes: /^\s*(y|yes|c|co|có)\s*$/i.test(answer) };
}
