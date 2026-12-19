#!/usr/bin/env node
// Performance spike (WBS-10.1): builds a 200-file sample PR in a temporary git repo, renders the static review page
// through the real CLI, and prints render time and embed sizes against NFR-001 (< 2 min) and NFR-002 (200 KB per file, 1,500 KB total).
// Zero dependencies (NFR-007). Usage: node scripts/perf-spike.mjs [--files 200] [--lines 300] [--json]
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const hub = path.join(root, 'bin', 'hub');
const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? Number(process.argv[i + 1]) : fallback; };
const FILES = arg('--files', 200), LINES = arg('--lines', 300);
const NFR001_LIMIT_MS = 2 * 60 * 1000, PER_FILE_KB = 200, TOTAL_KB = 1500;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'realizepr-spike-'));
const repoDir = path.join(work, 'repo'), projectDir = path.join(work, 'project');
fs.mkdirSync(repoDir); fs.mkdirSync(projectDir);
const git = (...args) => execFileSync('git', ['-C', repoDir, ...args], { encoding: 'utf8' });
const run = (args, cwd) => spawnSync(process.execPath, [hub, ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 30 });

const body = (file, variant) => Array.from({ length: LINES }, (_, n) => `export const v${file}_${n} = (input) => input.map((item) => item.id * ${n}${variant && n % 10 === 0 ? ' + 1' : ''}); // line ${n} of file ${file}`).join('\n') + '\n';
git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Spike'); git('config', 'user.email', 'spike@example.com');
const paths = Array.from({ length: FILES }, (_, i) => `src/m${String(i % 20).padStart(2, '0')}/file${String(i).padStart(3, '0')}.js`);
for (const p of paths) { fs.mkdirSync(path.dirname(path.join(repoDir, p)), { recursive: true }); fs.writeFileSync(path.join(repoDir, p), body(paths.indexOf(p), false)); }
// one file over the per-file cap, to exercise NFR-002
const bigPath = 'src/generated/big.js';
fs.mkdirSync(path.join(repoDir, 'src/generated'), { recursive: true });
fs.writeFileSync(path.join(repoDir, bigPath), `// ${'x'.repeat(100)}\n`.repeat(2500));
git('add', '-A'); git('commit', '-q', '-m', 'base');
for (const p of paths) fs.writeFileSync(path.join(repoDir, p), body(paths.indexOf(p), true));
fs.appendFileSync(path.join(repoDir, bigPath), '// changed\n');
git('add', '-A'); git('commit', '-q', '-m', 'sample PR');

let result;
try {
  run(['init'], projectDir);
  const configFile = path.join(projectDir, 'realizepr.config.json');
  fs.writeFileSync(configFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(configFile, 'utf8')), allowedRepoPaths: [repoDir] }));
  const scaffolded = run(['scaffold', 'spike', '1', '--base', 'HEAD~1', '--path', repoDir], projectDir);
  if (scaffolded.status !== 0) throw new Error(`scaffold failed: ${scaffolded.stderr}`);
  const out = path.join(work, 'page.html');
  const started = process.hrtime.bigint();
  const exported = run(['export', 'spike', '1', '--out', out], projectDir);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  if (exported.status !== 0) throw new Error(`export failed: ${exported.stderr}`);
  const html = fs.readFileSync(out, 'utf8');
  const embedded = (html.match(/<div class="fullview" data-loaded="1">/g) || []).length;
  const tooLarge = (html.match(/class="note">[^<]*KB/g) || []).length;
  const changedFiles = FILES + 1;
  result = {
    files: changedFiles, linesPerFile: LINES, renderMs: Math.round(elapsedMs), pageKb: Math.round(Buffer.byteLength(html) / 1024),
    filesEmbedded: embedded - tooLarge, filesOverCapNote: tooLarge,
    sourceKbAllFiles: Math.round(paths.reduce((sum, p, i) => sum + Buffer.byteLength(body(i, true)), 0) / 1024),
    nfr001: elapsedMs < NFR001_LIMIT_MS ? 'pass' : 'fail', limits: { perFileKb: PER_FILE_KB, totalKb: TOTAL_KB },
    node: process.version, platform: `${os.platform()} ${os.arch()}`,
  };
} finally { fs.rmSync(work, { recursive: true, force: true }); }

if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
else for (const [key, value] of Object.entries(result)) console.log(`${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
