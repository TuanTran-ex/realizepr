// Config loading: realizepr.config.json (found by walking up from the working directory) + defaults.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveWeights } from './priority.mjs';

export const TOOL_ROOT = path.dirname(fileURLToPath(import.meta.url));
export const CONFIG_NAME = 'realizepr.config.json';
// Read when a folder has no realizepr.config.json (configs created before the rename). Remove at 1.0.
export const LEGACY_CONFIG_NAME = 'review-hub.config.json';

export const DEFAULTS = {
  dataDir: '.realizepr/data',
  outDir: '.realizepr/site',
  cacheDir: '.realizepr/cache',
  localesDir: '.realizepr/locales',
  port: 4173,
  // Extra origins allowed to call the chat endpoint, e.g. a Tailscale Serve URL: "https://my-pc.tailnet.ts.net".
  allowedOrigins: [],
  // Folders outside the project that a git-source review may read, e.g. "../other-clone".
  allowedRepoPaths: [],
  // Modules (relative path or package name) exporting register({ registerSource, onBuilt, parseDiff }).
  plugins: [],
  // Static pages (CI, export): how much full-file content may be embedded.
  static: { embedMaxKbPerFile: 200, embedMaxKbTotal: 1500 },
  // CI: comment on a pull request that has no review data file. The page itself is optional unless requirePage is true
  // (FR-031): then the check is red until the page exists. CI reads it from the base branch.
  ci: { remindMissing: true, requirePage: false },
  // Claude Code hook: commands that open a pull request. Add your team's own PR script here.
  agent: { prCommands: ['gh pr create'] },
  // The background server started by `up` stops itself after this many minutes without a request (FR-028).
  server: { idleMinutes: 30 },
  // Reading order of the files (FR-009): the weight of each signal, 0 turns it off. See docs/PRIORITY.md.
  priority: { weights: {} },
  language: 'en',
  defaultRepo: null,
  testPattern: '(\\.spec\\.|\\.test\\.|__tests__|/test/|/tests/|_test\\.)',
  chat: {
    enabled: true,
    command: 'claude',
    model: 'haiku',
    // {model} and {system} are replaced; the prompt is written to stdin; the answer is read from stdout.
    args: ['-p', '--model', '{model}', '--tools', '', '--no-session-persistence', '--disable-slash-commands', '--setting-sources', '', '--system-prompt', '{system}'],
    timeoutSeconds: 120,
    // Optional second provider: { "command": "my-ai", "args": [] } (prompt on stdin, answer on stdout). `claude` is always available.
    custom: null,
  },
};

export function findConfigFile(startDir) {
  if (process.env.REALIZEPR_CONFIG) return path.resolve(process.env.REALIZEPR_CONFIG);
  let dir = path.resolve(startDir);
  for (;;) {
    for (const name of [CONFIG_NAME, LEGACY_CONFIG_NAME]) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function loadConfig(startDir = process.cwd()) {
  const file = findConfigFile(startDir);
  let user = {};
  if (file) {
    try { user = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { throw new Error(`${file}: invalid JSON (${error.message})`); }
  }
  const projectRoot = file ? path.dirname(file) : path.resolve(startDir);
  const merged = { ...DEFAULTS, ...user, chat: { ...DEFAULTS.chat, ...(user.chat || {}) }, static: { ...DEFAULTS.static, ...(user.static || {}) }, ci: { ...DEFAULTS.ci, ...(user.ci || {}) }, agent: { ...DEFAULTS.agent, ...(user.agent || {}) }, server: { ...DEFAULTS.server, ...(user.server || {}) } };
  // a wrong type, an unknown key or a bad weight stops here and names the field
  if (typeof merged.ci.requirePage !== 'boolean') throw new Error('ci.requirePage must be true or false');
  if (user.priority !== undefined && (user.priority === null || typeof user.priority !== 'object' || Array.isArray(user.priority))) throw new Error('priority must be an object like { "weights": { ... } }');
  for (const key of Object.keys(user.priority || {})) if (key !== 'weights') throw new Error(`priority.${key} is not a setting (use priority.weights)`);
  merged.priority = { weights: resolveWeights(user.priority?.weights) };
  const resolveDir = (value) => path.resolve(projectRoot, value);
  return {
    ...merged,
    configFile: file,
    projectRoot,
    dataDir: resolveDir(merged.dataDir),
    outDir: resolveDir(merged.outDir),
    cacheDir: resolveDir(merged.cacheDir),
    localesDir: resolveDir(merged.localesDir),
    toolRoot: TOOL_ROOT,
  };
}
