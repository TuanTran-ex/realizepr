// `realizepr stats`: how many pull requests have a review page, counted on this machine from one `gh` query (FR-033,
// FR-034, ADR-009, ADR-014). Nothing is sent anywhere and nothing is written.
import path from 'node:path';
import { OpenError, runGh } from './open.mjs';

export const DEFAULT_DAYS = 30;
export const DEFAULT_LIMIT = 500;

const isoDay = (date) => date.toISOString().slice(0, 10);

// { since: 'YYYY-MM-DD', limit } from the command line; a wrong value is an OpenError with exit code 2
export function parseStatsArgs(args, now = new Date()) {
  const value = (name) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  let since = isoDay(new Date(now.getTime() - DEFAULT_DAYS * 86400000));
  if (args.includes('--since')) {
    const given = value('--since');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(given ?? '') || Number.isNaN(Date.parse(`${given}T00:00:00Z`)) || isoDay(new Date(`${given}T00:00:00Z`)) !== given) throw new OpenError('--since needs a date like 2026-11-20', 2);
    since = given;
  }
  let limit = DEFAULT_LIMIT;
  if (args.includes('--limit')) {
    const given = value('--limit');
    if (!/^[1-9]\d*$/.test(given ?? '')) throw new OpenError('--limit needs a whole number of at least 1', 2);
    limit = Number(given);
  }
  return { since, limit };
}

// A PR has a page when it changes a *.json file directly inside the data folder.
export function hasPage(files, { projectRoot, dataDir }) {
  const folder = path.relative(projectRoot, dataDir).split(path.sep).join('/');
  const prefix = folder && folder !== '.' ? `${folder}/` : '';
  return (files || []).some((file) => typeof file?.path === 'string' && file.path.startsWith(prefix) && file.path.endsWith('.json') && !file.path.slice(prefix.length).includes('/'));
}

// One `gh pr list` call, run inside the project so gh finds the repository; returns { since, limit, total, withPage, incomplete }.
export function collectStats({ config, since, limit, gh = runGh }) {
  const args = ['pr', 'list', '--state', 'all', '--search', `created:>=${since}`, '--limit', String(limit), '--json', 'number,createdAt,files'];
  if (config.defaultRepo) args.push('--repo', config.defaultRepo);
  let list;
  try { list = JSON.parse(gh(args, { cwd: config.projectRoot })); }
  catch (error) {
    if (error instanceof OpenError) throw error;
    throw new OpenError(`cannot read the pull requests (${error.message}). Check that gh is logged in with access to the repository (gh auth login), or set "defaultRepo" in realizepr.config.json.`);
  }
  if (!Array.isArray(list)) throw new OpenError('cannot read the pull requests: gh answered with something else than a list.');
  return { since, limit, total: list.length, withPage: list.filter((pr) => hasPage(pr.files, config)).length, incomplete: list.length >= limit };
}

// the text to print, in the page language; `t` is the translator
export function formatStats(result, t) {
  if (result.total === 0) return t('stats.noData', { since: result.since });
  const lines = [
    t('stats.period', { since: result.since }),
    t('stats.total', { n: result.total }),
    t('stats.withPage', { n: result.withPage }),
    t('stats.ratio', { pct: Math.round((100 * result.withPage) / result.total) }),
  ];
  if (result.incomplete) lines.push('', t('stats.incomplete', { limit: result.limit, since: result.since }));
  lines.push('', t('stats.local'));
  return lines.join('\n');
}
