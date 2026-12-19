// Performance spike (NFR-001, NFR-002): build a synthetic PR with N changed files and measure the static export.
// Usage: node scripts/perf-spike.mjs [files=200] [--big]   (--big adds a few files over the 200 KB per-file limit)
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const hub = path.join(root, 'bin', 'hub');
const count = Number(process.argv[2]) || 200;
const withBig = process.argv.includes('--big');
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' });

const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spike-repo-'));
const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spike-proj-'));
git(repoDir, 'init', '-q', '-b', 'main');
git(repoDir, 'config', 'user.name', 'Spike'); git(repoDir, 'config', 'user.email', 'spike@example.com');
fs.writeFileSync(path.join(repoDir, 'README.md'), 'base\n');
git(repoDir, 'add', '-A'); git(repoDir, 'commit', '-q', '-m', 'base');
for (let i = 0; i < count; i++) {
  const dir = path.join(repoDir, 'src', `module${i % 20}`);
  fs.mkdirSync(dir, { recursive: true });
  const body = Array.from({ length: 80 }, (_, line) => `export function fn${i}_${line}(value) { return value + ${line}; }`).join('\n');
  fs.writeFileSync(path.join(dir, `file${i}.js`), `import { helper } from '../shared.js';\n${body}\n`);
}
if (withBig) for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(repoDir, `big${i}.js`), 'x'.repeat(300 * 1024) + '\n');
fs.writeFileSync(path.join(repoDir, 'src', 'shared.js'), 'export const helper = 1;\n');
git(repoDir, 'add', '-A'); git(repoDir, 'commit', '-q', '-m', 'sample pr');

const run = (...args) => {
  const started = process.hrtime.bigint();
  const result = spawnSync(process.execPath, [hub, ...args], { cwd: projectDir, encoding: 'utf8' });
  return { result, seconds: Number(process.hrtime.bigint() - started) / 1e9 };
};
run('init');
const configFile = path.join(projectDir, 'realizepr.config.json');
const settings = JSON.parse(fs.readFileSync(configFile, 'utf8'));
fs.writeFileSync(configFile, JSON.stringify({ ...settings, allowedRepoPaths: [repoDir] }));
const scaffold = run('scaffold', 'spike', '1', '--base', 'HEAD~1', '--path', repoDir);
if (scaffold.result.status !== 0) { console.error(scaffold.result.stderr); process.exit(1); }
const exported = run('export', 'spike', '1', '--out', 'page.html');
if (exported.result.status !== 0) { console.error(exported.result.stderr); process.exit(1); }

const html = fs.readFileSync(path.join(projectDir, 'page.html'), 'utf8');
const english = JSON.parse(fs.readFileSync(path.join(root, 'locales', 'en.json'), 'utf8'));
const tooLargeMarker = english['full.tooLarge'].replace(/\{kb\}.*$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const boxes = html.match(/<div class="fullview" data-loaded="1">[\s\S]*?<\/details>/g) || [];
const skipped = boxes.filter((box) => new RegExp(tooLargeMarker).test(box)).length;
const embedded = boxes.length - skipped;
const config = JSON.parse(fs.readFileSync(configFile, 'utf8')).static || { embedMaxKbPerFile: 200, embedMaxKbTotal: 1500 };
const pageKb = Buffer.byteLength(html) / 1024;
const report = {
  changedFiles: count + (withBig ? 4 : 1),
  scaffoldSeconds: +scaffold.seconds.toFixed(2),
  exportSeconds: +exported.seconds.toFixed(2),
  pageKb: +pageKb.toFixed(1),
  embeddedFiles: embedded,
  skippedTooLarge: skipped,
  rawSourceKb: +(Buffer.byteLength(fs.readFileSync(path.join(repoDir, 'src', 'module0', 'file0.js'))) * count / 1024).toFixed(0),
  limits: config,
  nfr001: exported.seconds + scaffold.seconds < 120 ? 'PASS' : 'FAIL',
  pageToRawRatio: +(pageKb / ((Buffer.byteLength(fs.readFileSync(path.join(repoDir, 'src', 'module0', 'file0.js'))) * count) / 1024)).toFixed(1),
};
console.log(JSON.stringify(report, null, 2));
if (process.env.KEEP_HTML) fs.copyFileSync(path.join(projectDir, 'page.html'), process.env.KEEP_HTML);
fs.rmSync(repoDir, { recursive: true, force: true }); fs.rmSync(projectDir, { recursive: true, force: true });
