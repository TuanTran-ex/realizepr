// CI helpers: the sticky pull request comment and the workflow installer.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.mjs';
import { decideOwned, readIfExists, applyChanges, readStamp, sha } from './install.mjs';

export const COMMENT_MARKER = '<!-- realizepr -->';

// FR-022: the one comment carries the link to the static page and the command that opens this PR locally
export function buildCommentBody({ url, fileCount, checkPassed, pr }) {
  const facts = [];
  if (fileCount !== undefined) facts.push(`${fileCount} files`);
  if (checkPassed !== undefined) facts.push(checkPassed ? 'check passed' : 'check failed');
  const open = /^\d+$/.test(String(pr ?? '')) ? [`**Open it locally** (with chat, in your own project): \`realizepr open ${pr}\``] : [];
  return [COMMENT_MARKER, `**Review page:** ${url}`, ...open, ...(facts.length ? [facts.join(' · ')] : [])].join('\n');
}

// runGh(args) runs the GitHub CLI and returns its stdout.
export function upsertComment({ repo, pr, body, runGh }) {
  const existing = runGh(['api', `repos/${repo}/issues/${pr}/comments`, '--paginate', '--jq', `.[] | select(.body | startswith("${COMMENT_MARKER}")) | .id`]);
  const commentId = existing.split('\n').map((line) => line.trim()).find(Boolean);
  if (commentId) {
    runGh(['api', '-X', 'PATCH', `repos/${repo}/issues/comments/${commentId}`, '-f', `body=${body}`]);
    return 'updated';
  }
  runGh(['api', '-X', 'POST', `repos/${repo}/issues/${pr}/comments`, '-f', `body=${body}`]);
  return 'created';
}

// Why a pull request is never reminded (and never required to have a page); null for an ordinary one (FR-030).
export function exemptReason(event) {
  const pullRequest = event.pull_request;
  if (!pullRequest) return 'not-a-pull-request';
  if (pullRequest.draft) return 'draft';
  const headRepo = pullRequest.head?.repo?.full_name;
  if (!headRepo || headRepo !== event.repository?.full_name) return 'fork';
  if (pullRequest.user?.type === 'Bot') return 'bot';
  return null;
}

// Why a pull request without a data file gets no reminder; null when it should get one.
export function reminderSkipReason({ event, remindMissing }) {
  if (remindMissing === false) return 'disabled';
  return exemptReason(event);
}

export function buildReminderBody({ repo, pr }) {
  return [
    COMMENT_MARKER,
    '**No review page yet** (optional, nothing is blocked)',
    '',
    `To add one: run \`realizepr scaffold ${repo} ${pr}\`, fill the data file it creates, run \`realizepr check ${repo} ${pr}\`, then commit the file to this branch and push.`,
    'To stop these reminders, set `ci.remindMissing` to `false` in `realizepr.config.json`.',
  ].join('\n');
}

// Required mode (FR-031): same steps, but the check is red until the page exists.
export function buildRequiredBody({ repo, pr }) {
  return [
    COMMENT_MARKER,
    '**Review page required** (this project sets `ci.requirePage`, so this check stays red until the page exists)',
    '',
    `To add it: run \`realizepr scaffold ${repo} ${pr}\`, fill the data file it creates, run \`realizepr check ${repo} ${pr}\`, then commit the file to this branch and push.`,
    'The setting is read from the base branch: a pull request cannot turn it off.',
  ].join('\n');
}

// Never throws: a missing reminder must not fail a build. Returns { required }: true when the project requires a
// page (ci.requirePage) and this pull request has none, so the caller must exit non-zero.
export function runCiMissing({ env, cwd, runGh, log }) {
  try {
    const event = env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
    const { remindMissing, requirePage } = loadConfig(cwd).ci;
    const exempt = exemptReason(event);
    if (exempt) { log(`no reminder: ${exempt}`); return { required: false }; }
    const required = requirePage === true;
    if (remindMissing === false && !required) { log('no reminder: disabled'); return { required: false }; }
    const repo = env.GITHUB_REPOSITORY || event.repository.full_name;
    const pr = event.pull_request.number;
    const body = required ? buildRequiredBody({ repo, pr }) : buildReminderBody({ repo, pr });
    // a comment that cannot be posted must not turn a required page into a green check
    try { log(`${required ? 'required' : 'reminder'} comment ${upsertComment({ repo, pr, body, runGh })}`); }
    catch (error) { log(`warning: no reminder posted (${error.message.split('\n')[0]})`); }
    if (required) log(`::error::No review page for this pull request, and this project requires one (ci.requirePage). Run: realizepr scaffold ${repo} ${pr}`);
    return { required };
  } catch (error) {
    log(`warning: no reminder posted (${error.message.split('\n')[0]})`);
    return { required: false };
  }
}

export function listPublishers(toolRoot) {
  return fs.readdirSync(path.join(toolRoot, 'ci', 'templates')).filter((file) => file.endsWith('.yml')).map((file) => file.slice(0, -4)).sort();
}

// Publishers that make the page reachable outside the repository's own access control (FR-023).
export const PUBLIC_PUBLISHERS = ['cloudflare', 'pages'];

// 'public' only when GitHub says so; any failure or unexpected answer counts as private.
export function detectVisibility(runGh) {
  try {
    const answer = runGh(['repo', 'view', '--json', 'isPrivate', '--jq', '.isPrivate']).trim();
    return answer === 'false' ? 'public' : 'private';
  } catch {
    return 'private';
  }
}

// Why install must stop, or null when it may go on.
export function publisherBlockReason({ publisher, visibility, confirmedPublic }) {
  if (!PUBLIC_PUBLISHERS.includes(publisher) || visibility === 'public' || confirmedPublic) return null;
  return `publisher "${publisher}" can make review pages readable by anyone, and this repository is private (or its visibility could not be determined). Use the default "artifact" publisher, or add --confirm-public if you accept that the pages may be public.`;
}

const PUBLIC_WARNING_STEP = `      - name: Warn that the review page may be public
        run: echo "::warning::This workflow was installed with --confirm-public for a private repository: review pages may be readable by anyone."
`;

export const WORKFLOW_FILE = '.github/workflows/realizepr.yml';

function workflowBody({ toolRoot, publisher, packageName, version, warnPublic = false }) {
  const known = listPublishers(toolRoot);
  if (!known.includes(publisher)) throw new Error(`unknown publisher "${publisher}" (known: ${known.join(', ')})`);
  let template = fs.readFileSync(path.join(toolRoot, 'ci', 'templates', `${publisher}.yml`), 'utf8');
  if (warnPublic) template = template.replace('    steps:\n', `    steps:\n${PUBLIC_WARNING_STEP}`);
  return template.replaceAll('__PACKAGE__', packageName).replaceAll('__VERSION__', version);
}

// What the CI part would write (new, same, update, or kept when the team edited the workflow).
export function planWorkflow({ projectRoot, ...options }) {
  return { part: 'ci', ...decideOwned({ file: WORKFLOW_FILE, current: readIfExists(projectRoot, WORKFLOW_FILE), body: workflowBody(options) }) };
}

// What `uninstall` would do with the workflow: remove it unless the team edited it. A workflow from before the markers
// counts as untouched when it equals one of the templates the tool can write.
export function planWorkflowRemoval({ projectRoot, toolRoot, removeEdited = false }) {
  const current = readIfExists(projectRoot, WORKFLOW_FILE);
  if (current === null) return [];
  const stamp = readStamp(current);
  const untouched = stamp ? sha(stamp.body) === stamp.hash : legacyWorkflowBodies(toolRoot).includes(current);
  return [{ part: 'ci', file: WORKFLOW_FILE, ...(untouched || removeEdited ? { status: 'remove' } : { status: 'kept', why: 'edited' }) }];
}

function legacyWorkflowBodies(toolRoot) {
  const manifest = JSON.parse(fs.readFileSync(path.join(toolRoot, 'package.json'), 'utf8'));
  return listPublishers(toolRoot).flatMap((publisher) => [false, true].map((warnPublic) => workflowBody({ toolRoot, publisher, packageName: manifest.name, version: manifest.version, warnPublic })));
}

export function installWorkflow({ projectRoot, ...options }) {
  const change = planWorkflow({ projectRoot, ...options });
  applyChanges(projectRoot, [change]);
  return path.join(projectRoot, WORKFLOW_FILE);
}
