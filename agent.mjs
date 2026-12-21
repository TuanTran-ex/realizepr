// Agent automation: the files `init --agent` adds to a repository.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig, DEFAULTS } from './config.mjs';
import { decideOwned, readIfExists, applyChanges, willWrite, readStamp, sha, lineDiff } from './install.mjs';

export const HOOK_COMMAND = 'command -v realizepr >/dev/null 2>&1 && realizepr agent-hook || true';
const BLOCK_START = '<!-- realizepr:start -->';
const BLOCK_END = '<!-- realizepr:end -->';
const CLAUDE_SKILL = '.claude/skills/realizepr-review-page/SKILL.md';
const SHARED_SKILL = '.agents/skills/realizepr-review-page/SKILL.md'; // read by Codex, Copilot and Antigravity
const CLAUDE_SETTINGS = '.claude/settings.json';
const AGENTS_FILE = 'AGENTS.md';
const COPILOT_HOOKS = { version: 1, hooks: { postToolUse: [{ type: 'command', matcher: 'bash', bash: HOOK_COMMAND, timeoutSec: 30 }] } };

// What each tool gets. `shared` hook files belong to the team and are merged into; `own` ones are ours.
const TOOL_FILES = {
  claude: { skill: CLAUDE_SKILL, hook: { file: CLAUDE_SETTINGS, shared: true } },
  codex: { skill: SHARED_SKILL, hook: { file: '.codex/hooks.json', shared: true } },
  copilot: { skill: SHARED_SKILL, hook: { file: '.github/hooks/realizepr.json', own: COPILOT_HOOKS } },
  antigravity: { skill: SHARED_SKILL },
};
export const AGENT_TOOLS = Object.keys(TOOL_FILES);

export function parseAgentList(text) {
  const tools = [...new Set(String(text ?? '').split(',').map((name) => name.trim()).filter(Boolean))];
  const unknown = tools.filter((name) => !AGENT_TOOLS.includes(name));
  if (!tools.length || unknown.length) return { error: `${unknown.length ? `unknown agent "${unknown[0]}"` : 'no agent named'} (known: ${AGENT_TOOLS.join(', ')})` };
  return { tools };
}

// Replaces the marked block, or appends it; the rest of the file is never changed.
export function upsertBlock(existingText, block) {
  const lineEnd = existingText.includes('\r\n') ? '\r\n' : '\n';
  const wanted = block.trimEnd().replaceAll('\n', lineEnd);
  const start = existingText.indexOf(BLOCK_START), end = existingText.indexOf(BLOCK_END);
  if (start === -1 && end === -1) {
    const separator = !existingText ? '' : existingText.endsWith(lineEnd) ? lineEnd : lineEnd + lineEnd;
    return { text: existingText + separator + wanted + lineEnd };
  }
  if (start === -1 || end < start) return { error: `${AGENTS_FILE}: the realizepr start and end markers do not pair up; fix them, then run again` };
  return { text: existingText.slice(0, start) + wanted + existingText.slice(end + BLOCK_END.length) };
}

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Adds our PostToolUse hook to Claude Code settings or Codex hooks (same shape); refuses anything it cannot merge
// without losing content.
export function mergeHookSettings(existingText, fileName = CLAUDE_SETTINGS) {
  const refuse = (why) => ({ error: `${fileName}: ${why}; left unchanged` });
  let settings = {};
  if (existingText?.trim()) {
    try { settings = JSON.parse(existingText); }
    catch { return refuse('not valid JSON'); }
  }
  if (!isPlainObject(settings)) return refuse('not a JSON object');
  const hooks = settings.hooks ?? {};
  if (!isPlainObject(hooks)) return refuse('"hooks" is not an object');
  const postToolUse = hooks.PostToolUse ?? [];
  if (!Array.isArray(postToolUse)) return refuse('"hooks.PostToolUse" is not a list');
  const installed = postToolUse.some((entry) => Array.isArray(entry?.hooks) && entry.hooks.some((hook) => String(hook?.command).includes('realizepr agent-hook')));
  if (installed) return { text: existingText, changed: false };
  const ourEntry = { matcher: 'Bash', hooks: [{ type: 'command', command: HOOK_COMMAND }] };
  return { text: JSON.stringify({ ...settings, hooks: { ...hooks, PostToolUse: [...postToolUse, ourEntry] } }, null, 2) + '\n', changed: true };
}

export function isIgnored(projectRoot, file) {
  try { execFileSync('git', ['-C', projectRoot, 'check-ignore', '-q', '--', file], { stdio: 'ignore' }); return true; }
  catch { return false; } // not ignored, or not a git repository
}

const isOurHook = (hook) => String(hook?.command).includes('realizepr agent-hook');

// What the agent part would write, without writing it. Each change: { file, status: new|update|same|kept, text }.
export function planAgentFiles({ projectRoot, toolRoot, dataDir, tools = AGENT_TOOLS }) {
  const changes = [], problems = [];
  const dataFolder = path.relative(projectRoot, dataDir).split(path.sep).join('/') || '.';
  const template = (name) => fs.readFileSync(path.join(toolRoot, 'agent', name), 'utf8').replaceAll('__DATA_DIR__', dataFolder);
  const add = (change) => { if (!changes.some((existing) => existing.file === change.file)) changes.push({ part: 'agent', ...change }); };
  const chosen = tools.map((name) => TOOL_FILES[name]);
  const skillFiles = [...new Set(chosen.map((tool) => tool.skill))];
  const hooks = chosen.map((tool) => tool.hook).filter(Boolean);

  // a skill file is ours until the team edits it (marker and hash); an edited one is theirs and stays
  const skill = template('SKILL.md');
  for (const file of skillFiles) add(decideOwned({ file, current: readIfExists(projectRoot, file), body: skill, style: 'html' }));

  const currentAgents = readIfExists(projectRoot, AGENTS_FILE);
  const agents = upsertBlock(currentAgents ?? '', template('agents-block.md'));
  if (agents.error) problems.push(agents.error);
  else add({ file: AGENTS_FILE, status: currentAgents === null ? 'new' : agents.text === currentAgents ? 'same' : 'update', text: agents.text });

  for (const hook of hooks) {
    const current = readIfExists(projectRoot, hook.file);
    if (hook.own) {
      // plain JSON has no room for a marker: ours only while it equals our text
      const text = JSON.stringify(hook.own, null, 2) + '\n';
      add({ file: hook.file, status: current === null ? 'new' : current === text ? 'same' : 'kept', text: current ?? text, ...(current !== null && current !== text ? { diff: lineDiff(text, current) } : {}) });
      continue;
    }
    const merged = mergeHookSettings(current, hook.file);
    if (merged.error) problems.push(merged.error);
    else add({ file: hook.file, status: merged.changed ? (current === null ? 'new' : 'update') : 'same', text: merged.text });
  }

  const installed = [...skillFiles, AGENTS_FILE, ...hooks.map((hook) => hook.file), `${dataFolder}/example.json`];
  return { changes, problems, installed, hasHooks: hooks.length > 0 };
}

// Plans and writes the agent part; the shape of the answer is what `init --agent` reports.
export function installAgentFiles(options) {
  const plan = planAgentFiles(options);
  applyChanges(options.projectRoot, plan.changes);
  return {
    written: willWrite(plan.changes).map((change) => change.file),
    kept: plan.changes.filter((change) => change.status === 'kept').map((change) => change.file),
    problems: plan.problems,
    ignored: plan.installed.filter((file) => isIgnored(options.projectRoot, file)),
    hasHooks: plan.hasHooks,
  };
}

// What `uninstall` would do with the agent part: remove our files, our hook entries and our AGENTS.md block.
export function planAgentRemoval({ projectRoot, toolRoot, dataDir, removeEdited = false }) {
  const changes = [], problems = [];
  const add = (change) => changes.push({ part: 'agent', ...change });
  const dataFolder = path.relative(projectRoot, dataDir).split(path.sep).join('/') || '.';
  const skillBody = fs.readFileSync(path.join(toolRoot, 'agent', 'SKILL.md'), 'utf8').replaceAll('__DATA_DIR__', dataFolder);
  const unedited = (current) => { const stamp = readStamp(current); return stamp ? sha(stamp.body) === stamp.hash : current === skillBody; };

  for (const file of [...new Set(Object.values(TOOL_FILES).map((tool) => tool.skill))]) {
    const current = readIfExists(projectRoot, file);
    if (current === null) continue;
    add(unedited(current) || removeEdited ? { file, status: 'remove' } : { file, status: 'kept', why: 'edited' });
  }

  const agentsText = readIfExists(projectRoot, AGENTS_FILE);
  if (agentsText !== null && agentsText.includes(BLOCK_START)) {
    const start = agentsText.indexOf(BLOCK_START), end = agentsText.indexOf(BLOCK_END);
    if (end < start) problems.push(`${AGENTS_FILE}: the realizepr start and end markers do not pair up; fix them, then run again`);
    else {
      const before = agentsText.slice(0, start), after = agentsText.slice(end + BLOCK_END.length);
      const rest = after.trim() === '' ? (before.trim() ? before.replace(/\s+$/, '') + (agentsText.includes('\r\n') ? '\r\n' : '\n') : '') : before + after.replace(/^(\r?\n)+/, '');
      add(rest.trim() === '' ? { file: AGENTS_FILE, status: 'remove', note: 'block' } : { file: AGENTS_FILE, status: 'edit', text: rest, note: 'block' });
    }
  }

  const hookFiles = new Set(Object.values(TOOL_FILES).map((tool) => tool.hook).filter(Boolean).map((hook) => hook.file));
  for (const file of hookFiles) {
    const current = readIfExists(projectRoot, file);
    if (current === null) continue;
    const own = Object.values(TOOL_FILES).find((tool) => tool.hook?.file === file)?.hook.own;
    if (own) { add(current === JSON.stringify(own, null, 2) + '\n' || removeEdited ? { file, status: 'remove' } : { file, status: 'kept', why: 'edited' }); continue; }
    let settings;
    try { settings = JSON.parse(current); } catch { if (current.includes('realizepr agent-hook')) problems.push(`${file}: not valid JSON, cannot remove the realizepr hook; remove it by hand`); continue; }
    const result = removeHookEntries(settings);
    if (!result.changed) continue;
    add(Object.keys(result.settings).length ? { file, status: 'edit', text: JSON.stringify(result.settings, null, 2) + '\n', note: 'hook' } : { file, status: 'remove', note: 'hook' });
  }
  return { changes, problems };
}

// Takes our PostToolUse entries out of a settings object; empty containers it leaves behind are dropped too.
export function removeHookEntries(settings) {
  if (!isPlainObject(settings) || !isPlainObject(settings.hooks) || !Array.isArray(settings.hooks.PostToolUse)) return { settings, changed: false };
  const kept = [];
  let changed = false;
  for (const entry of settings.hooks.PostToolUse) {
    if (!Array.isArray(entry?.hooks) || !entry.hooks.some(isOurHook)) { kept.push(entry); continue; }
    changed = true;
    const others = entry.hooks.filter((hook) => !isOurHook(hook));
    if (others.length) kept.push({ ...entry, hooks: others });
  }
  if (!changed) return { settings, changed: false };
  const hooks = { ...settings.hooks };
  if (kept.length) hooks.PostToolUse = kept; else delete hooks.PostToolUse;
  const next = { ...settings };
  if (Object.keys(hooks).length) next.hooks = hooks; else delete next.hooks;
  return { settings: next, changed: true };
}

// The last link wins: command output may quote other pull requests before the new one.
export function findPullRequest(text) {
  const match = [...text.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g)].at(-1);
  return match ? { repo: match[1], number: Number(match[2]) } : null;
}

// every string in the tool response, so a renamed result field does not silence the hook
const textsIn = (value) => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [];

export function loadProject(cwd) {
  const config = loadConfig(cwd);
  const configured = Array.isArray(config.agent.prCommands) ? config.agent.prCommands : DEFAULTS.agent.prCommands;
  const hasData = (repo, number) => fs.existsSync(config.dataDir) && fs.readdirSync(config.dataDir).filter((name) => name.endsWith('.json')).some((name) => {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(config.dataDir, name), 'utf8'));
      return String(data.repo).toLowerCase() === repo.toLowerCase() && Number(data.pr) === number;
    } catch { return false; }
  });
  return { prCommands: configured.filter((pattern) => typeof pattern === 'string' && pattern.trim()), hasData };
}

const parsedOrSelf = (value) => { try { return JSON.parse(value); } catch { return value; } };

// The shell command, its output and how to answer, for either hook input shape; null for anything else.
function readHookCall(input) {
  // Claude Code and Codex. Copilot running a Claude-format hook sends tool_result instead, so it stays silent here
  // and is reminded once, by its own hook file.
  if (input?.tool_name === 'Bash') {
    return { command: input.tool_input?.command, response: input.tool_response, reply: (additionalContext) => ({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext } }) };
  }
  if (input?.toolName === 'bash' || input?.toolName === 'powershell') {
    const toolArgs = typeof input.toolArgs === 'string' ? parsedOrSelf(input.toolArgs) : input.toolArgs;
    return { command: typeof toolArgs === 'string' ? toolArgs : toolArgs?.command, response: input.toolResult, reply: (additionalContext) => ({ additionalContext }) };
  }
  return null;
}

// The reply to a post-tool hook; null means say nothing. Never throws.
export function agentHookOutput({ rawInput, loadProject: load = loadProject, fallbackCwd = process.cwd() }) {
  try {
    const input = JSON.parse(rawInput);
    const call = readHookCall(input);
    if (typeof call?.command !== 'string') return null;
    const { command } = call;
    const pullRequest = findPullRequest(textsIn(call.response).join('\n'));
    if (!pullRequest) return null;
    const project = load(input.cwd || fallbackCwd);
    if (!project.prCommands.some((pattern) => command.includes(pattern)) || project.hasData(pullRequest.repo, pullRequest.number)) return null;
    const additionalContext = `Pull request ${pullRequest.repo}#${pullRequest.number} was just opened and has no review page yet. If it belongs to this repository, add the page now with the realizepr-review-page skill. The page is optional: skip it if the user does not want one.`;
    return JSON.stringify(call.reply(additionalContext));
  } catch { return null; }
}
