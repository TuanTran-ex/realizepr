// CI helpers: the sticky pull request comment and the workflow installer.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.mjs';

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

// Why a pull request without a data file gets no reminder; null when it should get one.
export function reminderSkipReason({ event, remindMissing }) {
  if (remindMissing === false) return 'disabled';
  const pullRequest = event.pull_request;
  if (!pullRequest) return 'not-a-pull-request';
  if (pullRequest.draft) return 'draft';
  const headRepo = pullRequest.head?.repo?.full_name;
  if (!headRepo || headRepo !== event.repository?.full_name) return 'fork';
  if (pullRequest.user?.type === 'Bot') return 'bot';
  return null;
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

// Never throws: a missing reminder must not fail a build.
export function runCiMissing({ env, cwd, runGh, log }) {
  try {
    const event = env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
    const reason = reminderSkipReason({ event, remindMissing: loadConfig(cwd).ci.remindMissing });
    if (reason) return log(`no reminder: ${reason}`);
    const repo = env.GITHUB_REPOSITORY || event.repository.full_name;
    const pr = event.pull_request.number;
    log(`reminder comment ${upsertComment({ repo, pr, body: buildReminderBody({ repo, pr }), runGh })}`);
  } catch (error) {
    log(`warning: no reminder posted (${error.message.split('\n')[0]})`);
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

export function installWorkflow({ projectRoot, toolRoot, publisher, packageName, version, warnPublic = false }) {
  const known = listPublishers(toolRoot);
  if (!known.includes(publisher)) throw new Error(`unknown publisher "${publisher}" (known: ${known.join(', ')})`);
  let template = fs.readFileSync(path.join(toolRoot, 'ci', 'templates', `${publisher}.yml`), 'utf8');
  if (warnPublic) template = template.replace('    steps:\n', `    steps:\n${PUBLIC_WARNING_STEP}`);
  const workflowFile = path.join(projectRoot, '.github', 'workflows', 'realizepr.yml');
  fs.mkdirSync(path.dirname(workflowFile), { recursive: true });
  fs.writeFileSync(workflowFile, template.replaceAll('__PACKAGE__', packageName).replaceAll('__VERSION__', version));
  return workflowFile;
}
