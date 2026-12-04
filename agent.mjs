// Agent automation: the files `init --agent` adds to a repository.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadConfig, DEFAULTS } from './config.mjs';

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

function isIgnored(projectRoot, file) {
  try { execFileSync('git', ['-C', projectRoot, 'check-ignore', '-q', '--', file], { stdio: 'ignore' }); return true; }
  catch { return false; } // not ignored, or not a git repository
}

export function installAgentFiles({ projectRoot, toolRoot, dataDir, tools = AGENT_TOOLS }) {
  const written = [], kept = [], problems = [];
  const dataFolder = path.relative(projectRoot, dataDir).split(path.sep).join('/') || '.';
  const template = (name) => fs.readFileSync(path.join(toolRoot, 'agent', name), 'utf8').replaceAll('__DATA_DIR__', dataFolder);
  const current = (file) => fs.existsSync(path.join(projectRoot, file)) ? fs.readFileSync(path.join(projectRoot, file), 'utf8') : null;
  const save = (file, text) => {
    if (current(file) === text) return;
    fs.mkdirSync(path.dirname(path.join(projectRoot, file)), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, file), text);
    written.push(file);
  };

  // A file we own that the team has edited is theirs: only write it when missing.
  const saveOwn = (file, text) => {
    if (current(file) === null) save(file, text);
    else if (current(file) !== text) kept.push(file);
  };
  const chosen = tools.map((name) => TOOL_FILES[name]);
  const skillFiles = [...new Set(chosen.map((tool) => tool.skill))];
  const hooks = chosen.map((tool) => tool.hook).filter(Boolean);

  const skill = template('SKILL.md');
  for (const file of skillFiles) saveOwn(file, skill);

  const agents = upsertBlock(current(AGENTS_FILE) ?? '', template('agents-block.md'));
  if (agents.error) problems.push(agents.error); else save(AGENTS_FILE, agents.text);

  for (const hook of hooks) {
    if (hook.own) { saveOwn(hook.file, JSON.stringify(hook.own, null, 2) + '\n'); continue; }
    const merged = mergeHookSettings(current(hook.file), hook.file);
    if (merged.error) problems.push(merged.error); else if (merged.changed) save(hook.file, merged.text);
  }

  const installed = [...skillFiles, AGENTS_FILE, ...hooks.map((hook) => hook.file), `${dataFolder}/example.json`];
  const ignored = installed.filter((file) => isIgnored(projectRoot, file));
  return { written, kept, problems, ignored, hasHooks: hooks.length > 0 };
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
