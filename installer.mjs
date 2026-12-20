// The install and uninstall commands (FR-016..FR-021): plan first, show the list, ask once, then write.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CONFIG_NAME, LEGACY_CONFIG_NAME, DEFAULTS, loadConfig } from './config.mjs';
import { loadStrings, makeT } from './i18n.mjs';
import { planAgentFiles, planAgentRemoval } from './agent.mjs';
import { planWorkflow, planWorkflowRemoval } from './ci.mjs';
import { planLocalIgnore, applyChanges, willWrite, readIfExists, isGitRepository, askConfirmation } from './install.mjs';

export const translator = ({ toolRoot, projectRoot, language }) => makeT(loadStrings({ toolRoot, localesDir: path.join(projectRoot, DEFAULTS.localesDir), language }));

// 'ok', 'not-logged-in' or 'missing': FR-018 installs what needs no GitHub and says what is left
export function ghState(run = (args) => execFileSync('gh', args, { stdio: 'ignore' })) {
  try { run(['--version']); } catch { return 'missing'; }
  try { run(['auth', 'status']); return 'ok'; } catch { return 'not-logged-in'; }
}

// Everything `init` would write for the chosen parts. Nothing is written here.
export function planInstall({ projectRoot, toolRoot, parts, publisher, tools, language, packageName, version, warnPublic = false }) {
  const changes = [];
  const problems = [];
  const configExists = [CONFIG_NAME, LEGACY_CONFIG_NAME].some((name) => fs.existsSync(path.join(projectRoot, name)));
  const dataFolder = '.realizepr/data';
  const dataDir = configExists ? loadConfig(projectRoot).dataDir : path.join(projectRoot, dataFolder);
  if (!configExists) {
    const settings = { language, defaultRepo: null, dataDir: dataFolder, outDir: '.realizepr/site', cacheDir: '.realizepr/cache', port: 4173, chat: { enabled: true, command: 'claude', model: 'haiku' } };
    changes.push({ part: 'config', file: CONFIG_NAME, status: 'new', text: JSON.stringify(settings, null, 2) + '\n' });
  }
  const example = '.realizepr/example-pr.json';
  if (readIfExists(projectRoot, example) === null) changes.push({ part: 'config', file: example, status: 'new', text: fs.readFileSync(path.join(toolRoot, 'examples', 'example-pr.json'), 'utf8') });
  changes.push({ part: 'config', ...planLocalIgnore(projectRoot) });
  let hasHooks = false;
  let installed = [];
  if (parts.ci) changes.push(planWorkflow({ projectRoot, toolRoot, publisher, packageName, version, warnPublic }));
  if (parts.agent) {
    const agent = planAgentFiles({ projectRoot, toolRoot, dataDir, tools });
    changes.push(...agent.changes);
    problems.push(...agent.problems);
    hasHooks = agent.hasHooks;
    installed = agent.installed;
  }
  return { changes, problems, hasHooks, configExists, installed, dataDir };
}

export function planUninstall({ projectRoot, toolRoot, parts, removeEdited }) {
  const changes = [], problems = [], notInstalled = [];
  if (parts.ci) {
    const ci = planWorkflowRemoval({ projectRoot, toolRoot, removeEdited });
    if (ci.length) changes.push(...ci); else notInstalled.push('ci');
  }
  if (parts.agent) {
    const agent = planAgentRemoval({ projectRoot, toolRoot, dataDir: loadConfig(projectRoot).dataDir, removeEdited });
    if (agent.changes.length) changes.push(...agent.changes); else notInstalled.push('agent');
    problems.push(...agent.problems);
  }
  return { changes, problems, notInstalled };
}

const LABEL = { new: 'install.new', update: 'install.update', same: 'install.same', kept: 'install.keep', edit: 'install.edit', remove: 'install.remove' };

// One line per file of a plan, in the page language.
export function describeChanges(changes, t, { hideSame = true } = {}) {
  return changes.filter((change) => !(hideSame && change.status === 'same')).map((change) => {
    const note = change.status === 'kept'
      ? `  (${t(change.why === 'edited' ? 'install.keptEdited' : 'install.keptDiff', { added: change.diff?.added ?? 0, removed: change.diff?.removed ?? 0 })})`
      : change.diff && (change.diff.added || change.diff.removed) ? `  (+${change.diff.added} -${change.diff.removed})` : change.note ? `  (${t(`install.note.${change.note}`)})` : '';
    return `  ${t(LABEL[change.status]).padEnd(8)} ${change.file}${note}`;
  });
}

export { applyChanges, willWrite, isGitRepository, askConfirmation };
