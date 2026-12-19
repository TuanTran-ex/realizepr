// Chat consent and providers (FR-010..FR-015, ADR-016, ADR-019, ADR-026, ADR-031).
// A person's choice lives in .realizepr/local.json (never committed); chat.enabled=false in the repo config always wins.
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULTS } from './config.mjs';

export const LOCAL_NAME = 'local.json';
// the three local file kinds that must never be committed: this person's choice, the cache and the server state
export const IGNORED_LOCAL = ['site/', 'cache/', 'local.json', 'server.json'];

const localDir = (config) => path.join(config.projectRoot, '.realizepr');
const localFile = (config) => path.join(localDir(config), LOCAL_NAME);

// make sure the local files are git-ignored before any of them is written (NFR-014)
export function ensureLocalIgnored(config) {
  const dir = localDir(config);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, '.gitignore');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const have = new Set(current.split(/\r?\n/).map((line) => line.trim()));
  const missing = IGNORED_LOCAL.filter((line) => !have.has(line));
  if (missing.length) fs.writeFileSync(file, `${current}${current && !current.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
  return missing;
}

export function readLocal(config) {
  try { const value = JSON.parse(fs.readFileSync(localFile(config), 'utf8')); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}

// only the fields below are ever stored: a decision, the provider, the command that was confirmed and when. No keys.
export function writeLocal(config, patch) {
  ensureLocalIgnored(config);
  const next = { ...readLocal(config), ...patch };
  const allowed = ['chat_decision', 'chat_provider', 'chat_confirmed_command', 'chat_confirmed_at'];
  fs.writeFileSync(localFile(config), JSON.stringify(Object.fromEntries(Object.entries(next).filter(([key]) => allowed.includes(key))), null, 2) + '\n');
  return next;
}

// FR-011: `claude` is built in; any other CLI is a custom command set in the repo config (chat.custom, or a chat.command other than claude)
export function providers(config) {
  const chat = config.chat;
  // the built-in provider follows chat.args when the project keeps `claude` as its command (a project may tune the flags)
  const list = [{ id: 'claude', command: 'claude', args: chat.command === 'claude' && Array.isArray(chat.args) ? chat.args : DEFAULTS.chat.args, builtIn: true }];
  const custom = chat.custom?.command ? { command: chat.custom.command, args: chat.custom.args || [] } : chat.command && chat.command !== 'claude' ? { command: chat.command, args: chat.args || [] } : null;
  if (custom) list.push({ id: 'custom', ...custom, builtIn: false });
  return list;
}

export function selectedProvider(config, local = readLocal(config)) {
  const list = providers(config);
  const preferred = list.find((provider) => provider.id === local.chat_provider);
  return preferred || list.find((provider) => provider.id === 'custom') || list[0];
}

// the words of the command with {model} filled in; {system} is left as it is so a change of language does not look like a new command
const fingerprintOf = (provider, config) => JSON.stringify([provider.command, ...provider.args.map((arg) => arg.split('{model}').join(config.chat.model))]);
export const fullCommand = (provider, config, system) => [provider.command, ...provider.args.map((arg) => arg.split('{model}').join(config.chat.model).split('{system}').join(system))];

// FR-012 / FR-013: what may happen when somebody asks. `ready` is the only state in which anything is sent.
export function chatGate(config, local = readLocal(config)) {
  if (!config.chat.enabled) return { state: 'disabled' };
  const provider = selectedProvider(config, local);
  // an empty chat.command means "no AI command" on purpose; the built-in claude is only the default for an unset command
  if (!config.chat.command && !config.chat.custom?.command) return { state: 'not-configured', provider };
  if (local.chat_decision === 'declined') return { state: 'declined', provider };
  if (local.chat_decision === 'accepted') {
    return local.chat_confirmed_command === fingerprintOf(provider, config) ? { state: 'ready', provider } : { state: 'needs-consent', provider, reason: 'command-changed' };
  }
  return { state: 'needs-consent', provider };
}

// FR-012: the notice shows the full command, the provider, the data that is sent and how to turn chat off
export function consentNotice(config, system) {
  const gate = chatGate(config);
  const choices = providers(config).map((provider) => ({ id: provider.id, builtIn: provider.builtIn, command: fullCommand(provider, config, system) }));
  return { state: gate.state, reason: gate.reason || null, selected: selectedProvider(config).id, providers: choices, data: ['file content', 'diff'], turnOff: 'chat.enabled' };
}

export function recordDecision(config, { decision, provider }) {
  if (!['accepted', 'declined'].includes(decision)) throw new Error('decision must be "accepted" or "declined"');
  const list = providers(config);
  const chosen = list.find((entry) => entry.id === provider) || selectedProvider(config);
  return writeLocal(config, {
    chat_decision: decision,
    chat_provider: chosen.id,
    chat_confirmed_command: decision === 'accepted' ? fingerprintOf(chosen, config) : undefined,
    chat_confirmed_at: new Date().toISOString(),
  });
}
