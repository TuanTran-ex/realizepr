import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const binHubPath = path.join(repoRoot, 'bin', 'hub');

export function runHub(args, { cwd, env = {}, input }) {
  const result = spawnSync(process.execPath, [binHubPath, ...args], { cwd, env: { ...process.env, ...env }, input, encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

export function makeTempDir(prefix = 'realizepr-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function makeTempGitRepo() {
  const repoDir = makeTempDir('realizepr-repo-');
  const git = (...gitArgs) => execFileSync('git', ['-C', repoDir, ...gitArgs], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test User');
  git('config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(repoDir, 'README.md'), 'hello\n');
  git('add', '-A'); git('commit', '-q', '-m', 'first');
  fs.writeFileSync(path.join(repoDir, 'a.js'), 'const value = 1;\n');
  git('add', '-A'); git('commit', '-q', '-m', 'add a.js');
  return repoDir;
}

// lets a test project review a git clone that lives outside it
export function allowRepoPath(projectDir, repoDir) {
  const configFile = path.join(projectDir, 'realizepr.config.json');
  const settings = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  fs.writeFileSync(configFile, JSON.stringify({ ...settings, allowedRepoPaths: [...(settings.allowedRepoPaths || []), repoDir] }));
}

export function listPublishedFiles(rootDir = repoRoot) {
  const output = execFileSync('git', ['-C', rootDir, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' });
  return output.split('\n').filter(Boolean).filter((file) => fs.statSync(path.join(rootDir, file), { throwIfNoEntry: false })?.isFile());
}

// Owner-only identifiers that must never be published; the list file is not tracked by git.
export function loadPrivatePatterns(rootDir = repoRoot) {
  const listFile = path.join(rootDir, '.private-patterns');
  if (!fs.existsSync(listFile)) return [];
  return fs.readFileSync(listFile, 'utf8').split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('#')).map((line) => new RegExp(line, 'i'));
}
