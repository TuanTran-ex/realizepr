// `realizepr open <pr>`: fetch the PR's review file through `gh`, without touching the working tree (FR-025, FR-027).
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';

// a failure the user can act on: message is the whole explanation, code is the exit code
export class OpenError extends Error {
  constructor(message, code = 1) { super(message); this.exitCode = code; }
}

const GH_MISSING = 'GitHub CLI (gh) not found. Install it from https://cli.github.com and run "gh auth login".';

export function runGh(args, { cwd } = {}) {
  try { return execFileSync('gh', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (error) {
    if (error.code === 'ENOENT') throw new OpenError(GH_MISSING);
    const detail = String(error.stderr || error.message).trim().split('\n')[0];
    throw Object.assign(new Error(detail), { ghFailed: true });
  }
}

const posix = (value) => value.split(path.sep).join('/');

export function resolveRepo(config, gh = runGh) {
  if (config.defaultRepo) return config.defaultRepo;
  try { return gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'], { cwd: config.projectRoot }).trim(); }
  catch (error) {
    if (error instanceof OpenError) throw error;
    throw new OpenError(`cannot tell which GitHub repository this project belongs to (${error.message}). Run it inside the clone, or set "defaultRepo" in realizepr.config.json.`);
  }
}

// returns { name, data, headSha }; throws OpenError with the reason (not logged in, no access, PR not in the repo, no review file)
export function fetchReviewFile({ config, repo, number, gh = runGh }) {
  try { gh(['auth', 'status']); }
  catch (error) {
    if (error instanceof OpenError) throw error;
    throw new OpenError('gh is not logged in or has no access. Run: gh auth login');
  }
  let info;
  try { info = JSON.parse(gh(['pr', 'view', String(number), '--repo', repo, '--json', 'headRefOid,headRepository,headRepositoryOwner,files'])); }
  catch (error) {
    if (error instanceof OpenError) throw error;
    if (/not found|could not resolve|no pull requests? found/i.test(error.message)) throw new OpenError(`PR #${number} does not exist in ${repo}.`);
    throw new OpenError(`cannot read PR #${number} of ${repo}: ${error.message}. Check that gh is logged in with access to the repository (gh auth status).`);
  }
  const headRepo = info.headRepositoryOwner?.login && info.headRepository?.name ? `${info.headRepositoryOwner.login}/${info.headRepository.name}` : repo;
  const folder = posix(path.relative(config.projectRoot, config.dataDir));
  const prefix = folder && folder !== '.' ? `${folder}/` : '';
  const base = `${repo.split('/').at(-1)}-${number}.json`;
  const candidates = (info.files || []).map((file) => file.path).filter((file) => file.startsWith(prefix) && file.endsWith('.json') && !file.slice(prefix.length).includes('/'))
    .sort((a, b) => Number(b.endsWith(`/${base}`) || b === base) - Number(a.endsWith(`/${base}`) || a === base));
  for (const file of candidates) {
    let data;
    try { data = JSON.parse(gh(['api', '-H', 'Accept: application/vnd.github.raw', `repos/${headRepo}/contents/${file}?ref=${info.headRefOid}`])); } catch { continue; }
    if (data && typeof data === 'object' && data.repo === repo && String(data.pr) === String(number)) return { name: path.posix.basename(file), data, headSha: info.headRefOid };
  }
  throw new OpenError(`PR #${number} has no review page yet. Ask the author to create one: realizepr scaffold ${repo} ${number}, fill the file, commit it to the PR branch.`, 3);
}

// no browser is opened when REALIZEPR_BROWSER=none; REALIZEPR_BROWSER may name another command
export function openBrowser(url) {
  const custom = process.env.REALIZEPR_BROWSER;
  if (custom === 'none') return;
  const [command, args] = custom ? [custom, [url]] : process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try { const child = spawn(command, args, { detached: true, stdio: 'ignore' }); child.on('error', () => {}); child.unref(); } catch { /* the address is printed anyway */ }
}
