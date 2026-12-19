// COMP-005: rule-based priority of the files of a pull request (ADR-003, ADR-021). No AI is used.
// A score is the sum of signal points; weights multiply the points (default 1, 0 turns a signal off).
import path from 'node:path';

export const SIGNALS = ['lines', 'path', 'tests', 'imports', 'flag'];
export const DEFAULT_WEIGHTS = Object.freeze({ lines: 1, path: 1, tests: 1, imports: 1, flag: 1 });

// Maximum points of each signal at weight 1 (documented in docs/PRIORITY.md; a test keeps the two in step).
export const POINTS = Object.freeze({
  lines: 20,        // 0..20, linear in changed lines, reached at LINES_CAP
  path: { security: 40, migration: 35, config: 20, source: 10, other: 0, test: 0, docs: 0, generated: 0 },
  tests: 15,        // a source file whose companion test is not among the changed files
  imports: 15,      // one point for each other changed file that imports it
  flag: 30,         // the author flagged the file
});
export const LINES_CAP = 400;

const CODE_EXT = /\.(m?[jt]sx?|cjs|py|rb|go|rs|java|kt|swift|php|cs|c|cc|cpp|h|hpp|sh|css|scss|html|vue|svelte|sql|prisma)$/i;
const KINDS = [
  ['generated', /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|npm-shrinkwrap\.json|composer\.lock|Gemfile\.lock|poetry\.lock|Cargo\.lock)$|\.min\.(js|css)$|(^|\/)(dist|build|vendor|node_modules)\//i],
  ['docs', /\.(md|mdx|rst|txt)$|(^|\/)docs?\//i],
  ['security', /(^|[\/._-])(auth(?!or(?![iz]))\w*|login|logout|session|token|crypto\w*|permission\w*|password\w*|credential\w*|secret\w*|acl|oauth\w*)([\/._-]|$)|(^|\/)\.env/i],
  ['migration', /(^|\/)(migrations?|db\/migrate)\/|\.sql$|(^|[\/._-])schema\.(prisma|rb)$/i],
  ['config', /(^|\/)\.github\/|(^|\/)(Dockerfile|Makefile)$|\.ya?ml$|\.toml$|\.ini$|(^|[\/._-])config([\/._-]|$)|(^|\/)(package\.json|tsconfig[^/]*\.json)$/i],
];

export function fileKind(filePath, testRe) {
  if (testRe && testRe.test(filePath)) return 'test';
  for (const [kind, re] of KINDS) if (re.test(filePath)) return kind;
  return CODE_EXT.test(filePath) ? 'source' : 'other';
}

// FR-009: `priority.weights` of the config; a missing key keeps its default, a bad value is an error naming the field.
export function resolveWeights(user) {
  if (user === undefined || user === null) return { ...DEFAULT_WEIGHTS };
  if (typeof user !== 'object' || Array.isArray(user)) throw new Error('priority.weights must be an object of numbers');
  const weights = { ...DEFAULT_WEIGHTS };
  for (const [key, value] of Object.entries(user)) {
    if (!SIGNALS.includes(key)) throw new Error(`priority.weights.${key} is not a signal (use ${SIGNALS.join(', ')})`);
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`priority.weights.${key} must be a number >= 0 (got ${JSON.stringify(value)})`);
    weights[key] = value;
  }
  return weights;
}

const round1 = (value) => Math.round(value * 10) / 10;

// relative imports found in the diff lines of a file (added and context lines), resolved against the changed files
const JS_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)['"]([^'"]+)['"]/g;
const PY_IMPORT = /^\s*from\s+(\.+)([\w.]*)\s+import\s+(.*)$/;
const JS_FILE = /\.(m?[jt]sx?|cjs)$/i;
const PY_FILE = /\.py$/i;
const JS_TRY = ['', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.json', '/index.js', '/index.mjs', '/index.ts', '/index.tsx'];

function importedPaths(file, known) {
  const found = new Set();
  const dir = path.posix.dirname(file.path);
  const add = (candidates) => { for (const candidate of candidates) if (known.has(candidate)) { found.add(candidate); return; } };
  for (const line of file.lines || []) {
    if (line.startsWith('-') || line.startsWith('@@')) continue;
    const text = line.slice(1);
    if (JS_FILE.test(file.path)) {
      for (const match of text.matchAll(JS_IMPORT)) {
        if (!match[1].startsWith('.')) continue;
        const target = path.posix.normalize(path.posix.join(dir, match[1]));
        add(JS_TRY.map((suffix) => target + suffix));
      }
    } else if (PY_FILE.test(file.path)) {
      const match = text.match(PY_IMPORT);
      if (match) {
        const up = path.posix.join(dir, ...Array(Math.max(match[1].length - 1, 0)).fill('..'));
        const base = path.posix.normalize(path.posix.join(up, match[2].replaceAll('.', '/')));
        const inBase = (name) => path.posix.join(base, name); // join folds a base of '.' away, so a root file is `util.py`, not `./util.py`
        if (match[2]) add([`${base}.py`, inBase('__init__.py')]); else add([inBase('__init__.py')]);
        // `from . import util` and `from .pkg import a, b` name modules of the package
        for (const name of match[3].replace(/[()]/g, '').split(',').map((part) => part.trim().split(/\s+as\s+/)[0]).filter((part) => /^\w+$/.test(part))) add([inBase(`${name}.py`), inBase(`${name}/__init__.py`)]);
      }
    }
  }
  found.delete(file.path);
  return found;
}

// files: [{ path, add, del, lines }]; flags: Map(path -> author text); returns one entry per file, in input order
export function scoreFiles({ files, weights = DEFAULT_WEIGHTS, flags = new Map(), testRe = null }) {
  const known = new Set(files.map((file) => file.path));
  const kinds = new Map(files.map((file) => [file.path, fileKind(file.path, testRe)]));
  const testStems = files.filter((file) => kinds.get(file.path) === 'test').map((file) => path.posix.basename(file.path).toLowerCase());
  const importers = new Map(files.map((file) => [file.path, 0]));
  for (const file of files) for (const target of importedPaths(file, known)) importers.set(target, importers.get(target) + 1);

  return files.map((file) => {
    const kind = kinds.get(file.path);
    const parts = [];
    const give = (signal, raw, reason) => { const points = round1(raw * weights[signal]); if (points > 0) parts.push({ signal, points, ...reason }); };
    const changed = (file.add || 0) + (file.del || 0);
    give('lines', POINTS.lines * Math.min(changed, LINES_CAP) / LINES_CAP, { key: 'prio.r.lines', vars: { n: changed } });
    give('path', POINTS.path[kind] ?? 0, { key: `prio.r.path.${kind}`, vars: {} });
    if (['source', 'security', 'migration'].includes(kind)) {
      const stem = path.posix.basename(file.path).replace(/\.[^.]+$/, '').toLowerCase();
      const stemRe = new RegExp(`(^|[^a-z0-9])${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`);
      if (stem.length >= 2 && !testStems.some((name) => stemRe.test(name))) give('tests', POINTS.tests, { key: 'prio.r.noTest', vars: {} });
    }
    const count = importers.get(file.path);
    if (count) give('imports', Math.min(count, POINTS.imports), { key: 'prio.r.imports', vars: { n: count } });
    const flag = flags.get(file.path);
    if (flag !== undefined) give('flag', POINTS.flag, { key: 'prio.r.flag', vars: { text: flag }, source: 'author' });
    parts.sort((a, b) => b.points - a.points);
    return { path: file.path, kind, score: round1(parts.reduce((sum, part) => sum + part.points, 0)), flagged: parts.some((part) => part.signal === 'flag'), reasons: parts };
  });
}

// highest score first; ties by path so every build gives the same order (FR-008)
export const rankFiles = (scored) => [...scored].sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
export const allScoresEqual = (scored) => scored.length > 0 && scored.every((entry) => entry.score === scored[0].score);

// FR-007: the author's flags, from `flag` on the file entries of the decisions; matchFn(path, pattern) says whether a glob covers a path
export function collectFlags(decisions, filePaths, matchFn) {
  const flags = new Map();
  for (const decision of decisions || []) {
    for (const entry of decision.files || []) {
      if (!entry || typeof entry !== 'object' || typeof entry.flag !== 'string' || !entry.flag.trim()) continue;
      for (const filePath of filePaths) {
        if (!matchFn(filePath, entry.match)) continue;
        flags.set(filePath, flags.has(filePath) ? `${flags.get(filePath)}; ${entry.flag.trim()}` : entry.flag.trim());
      }
    }
  }
  return flags;
}
