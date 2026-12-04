// CI helpers: the sticky pull request comment and the workflow installer.
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.mjs';

export const COMMENT_MARKER = '<!-- realizepr -->';

export function buildCommentBody({ url, fileCount, checkPassed }) {
  const facts = [];
  if (fileCount !== undefined) facts.push(`${fileCount} files`);
  if (checkPassed !== undefined) facts.push(checkPassed ? 'check passed' : 'check failed');
  return [COMMENT_MARKER, `**Review page:** ${url}`, ...(facts.length ? [facts.join(' · ')] : [])].join('\n');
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

export function installWorkflow({ projectRoot, toolRoot, publisher, packageName, version }) {
  const known = listPublishers(toolRoot);
  if (!known.includes(publisher)) throw new Error(`unknown publisher "${publisher}" (known: ${known.join(', ')})`);
  const template = fs.readFileSync(path.join(toolRoot, 'ci', 'templates', `${publisher}.yml`), 'utf8');
  const workflowFile = path.join(projectRoot, '.github', 'workflows', 'realizepr.yml');
  fs.mkdirSync(path.dirname(workflowFile), { recursive: true });
  fs.writeFileSync(workflowFile, template.replaceAll('__PACKAGE__', packageName).replaceAll('__VERSION__', version));
  return workflowFile;
}
