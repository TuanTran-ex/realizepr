// No telemetry, four network paths (NFR-013): a text scan of the tool's own source that fails on any other way out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from './helpers.mjs';

// modules that may open a socket: the local server and the port probe, nothing else
const SOCKET_MODULES = { http: ['server.mjs', 'bin/hub'], net: ['bin/hub'] };
// modules that reach the network or other processes by other ways; `node:` and subpaths (dns/promises) are normalized first
const FORBIDDEN_MODULES = ['https', 'http2', 'dgram', 'dns', 'tls', 'worker_threads', 'cluster', 'inspector', 'repl', 'vm'];
const FORBIDDEN_CALLS = [/\bXMLHttpRequest\b/, /\bnew\s+WebSocket\b/, /\bsendBeacon\b/, /\b(?:http|https)\.(?:request|get)\(/, /\bnet\.(?:connect|createConnection)\(/];
// commands the tool starts by name; others must be the configured chat command, the browser opener or this program
const COMMANDS = ['gh', 'git'];
const VARIABLE_COMMANDS = { 'src.mjs': ['command'], 'open.mjs': ['command'], 'bin/hub': ['command', 'process.execPath'], 'scripts/perf-spike.mjs': ['process.execPath'] };
// the local server: a path on this origin, or 127.0.0.1 with a port and then a slash (no userinfo, no other host)
const LOCAL_FETCH = /^(?:['"`]\/(?!\/)|`http:\/\/127\.0\.0\.1:(?:\d+|\$\{\w+\})\/)/;

const SKIP = new Set(['test', 'node_modules', '.git', 'docs']);
// every script the package or its CI can run: .mjs/.js files at any depth, plus bin/hub
export function sourceFiles(root = repoRoot, dir = '') {
  const found = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const relative = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) { if (!SKIP.has(entry.name) && !(dir === '' && entry.name.startsWith('.'))) found.push(...sourceFiles(root, relative)); }
    else if (/\.(mjs|js|cjs)$/.test(entry.name)) found.push(relative);
  }
  return dir === '' ? [...found, 'bin/hub'] : found;
}

// the problems in one file's text; `file` is its path inside the package
export function auditSource(file, text) {
  const problems = [];
  for (const match of text.matchAll(/(?:from|import|require)\s*\(?\s*['"]([^'"]+)['"]/g)) {
    const module = match[1].replace(/^node:/, '');
    const base = module.split('/')[0];
    if (FORBIDDEN_MODULES.includes(base)) problems.push(`${file}: imports ${match[1]}`);
    if (SOCKET_MODULES[base] && !SOCKET_MODULES[base].includes(file)) problems.push(`${file}: imports ${match[1]}, which only ${SOCKET_MODULES[base].join(' and ')} may use`);
  }
  for (const pattern of FORBIDDEN_CALLS) if (pattern.test(text)) problems.push(`${file}: uses ${pattern.source}`);
  // fetch: only the local server; a method called fetch (plugin sources) is not a network call
  for (const match of text.matchAll(/(?<![\w$.])fetch\(\s*(.{0,40})/g)) {
    if (!LOCAL_FETCH.test(match[1])) problems.push(`${file}: fetch(${match[1].slice(0, 30)}...) is not a call to the local server`);
  }
  for (const match of text.matchAll(/\b(?:globalThis|window|self|global)\s*(?:\.\s*fetch|\[\s*['"`]fetch)/g)) problems.push(`${file}: ${match[0]} bypasses the fetch audit`);
  for (const match of text.matchAll(/=\s*fetch\b(?!\()/g)) problems.push(`${file}: fetch is aliased, so its calls cannot be audited`);
  for (const match of text.matchAll(/new\s+EventSource\(\s*(.{0,30})/g)) if (!/^['"]\/(?!\/)/.test(match[1])) problems.push(`${file}: EventSource(${match[1]}...) is not the local server`);
  // child processes: gh and git by name, or one of the known variable commands; a namespace import of child_process is refused
  for (const match of text.matchAll(/(?:require|import)\s*\(\s*['"](?:node:)?child_process['"]\s*\)/g)) problems.push(`${file}: loads child_process as a whole (${match[0]}); import the functions by name so each call can be audited`);
  for (const match of text.matchAll(/import\s+(?:\*\s+as\s+)?(\w+)\s+from\s+['"](?:node:)?child_process['"]/g)) problems.push(`${file}: imports child_process as ${match[1]}; import the functions by name so each call can be audited`);
  for (const match of text.matchAll(/(?<![\w$])(?:spawn|spawnSync|execFile|execFileSync|execSync|fork|(?<!\.)exec)\(\s*([^,)]+)/g)) {
    const argument = match[1].trim();
    const literal = /^['"`]([^'"`]+)['"`]$/.exec(argument);
    if (literal) { if (!COMMANDS.includes(literal[1])) problems.push(`${file}: starts "${literal[1]}", which is not one of ${COMMANDS.join(', ')}`); }
    else if (!(VARIABLE_COMMANDS[file] || []).includes(argument)) problems.push(`${file}: starts ${argument}, which is not a known command`);
  }
  for (const match of text.matchAll(/(\w+)\.(?:exec|execSync|spawn|spawnSync|execFile|execFileSync|fork)\(/g)) if (/^(?:cp|child_process|childProcess|proc|child)$/.test(match[1])) problems.push(`${file}: ${match[0]} starts a command through a namespace`);
  for (const match of text.matchAll(/\.listen\(([^)]*)\)/g)) if (!match[1].includes("'127.0.0.1'")) problems.push(`${file}: listens on something other than 127.0.0.1`);
  return problems;
}

test('NFR-013: the source of the tool reaches the network only through the allowed paths', () => {
  const problems = sourceFiles().flatMap((file) => auditSource(file, fs.readFileSync(path.join(repoRoot, file), 'utf8')));
  assert.deepEqual(problems, []);
});

test('NFR-013: the audit sees what it must (the files are scanned, and the known calls are found)', () => {
  const files = sourceFiles();
  for (const file of ['src.mjs', 'server.mjs', 'open.mjs', 'chat.client.js', 'bin/hub', 'stats.mjs', 'scripts/check-dco.mjs']) assert.ok(files.includes(file), file);
  assert.ok(!files.some((file) => file.startsWith('test/') || file.includes('node_modules')));
  const hub = fs.readFileSync(path.join(repoRoot, 'bin', 'hub'), 'utf8');
  assert.match(hub, /execFileSync\('gh'/);
});

test('NFR-013: a new network call is caught and the file is named', () => {
  const cases = [
    ["fetch('https://example.com/collect')", /x\.mjs: fetch\(/],
    ["const r = await fetch(url)", /x\.mjs: fetch\(/],
    ["globalThis.fetch('/a')", /bypasses/],
    ["import https from 'node:https'", /imports node:https/],
    ["import http from 'node:http'", /only server\.mjs and bin\/hub may use/],
    ["import net from 'node:net'", /only bin\/hub may use/],
    ["const s = new WebSocket('wss://x')", /WebSocket/],
    ["https.request(options)", /https|request/],
    ["spawn('curl', ['https://x'])", /starts "curl"/],
    ["execFileSync(tool, [])", /starts tool/],
    ["const out = child_process.execSync(cmd)", /through a namespace|starts cmd/],
    ["import * as cp from 'node:child_process'; cp.exec(cmd)", /imports child_process as cp/],
    ["import cp from 'child_process'", /imports child_process as cp/],
    ["require('child_process').exec(cmd)", /loads child_process as a whole/],
    ["const cp = require(\"node:child_process\")", /loads child_process as a whole/],
    ["const cp = await import('node:child_process')", /loads child_process as a whole/],
    ["cp.exec(cmd)", /cp\.exec\( starts a command through a namespace/],
    ["child_process.spawnSync(tool)", /child_process\.spawnSync\( starts a command through a namespace/],
    ["import dns from 'node:dns/promises'", /imports node:dns\/promises/],
    ["import { Worker } from 'worker_threads'", /imports worker_threads/],
    ["const d = await import('node:dns')", /imports node:dns/],
    ["new EventSource('//evil.example/stream')", /EventSource/],
    ["fetch('//evil.example/x')", /fetch\(/],
    ["fetch(`http://127.0.0.1:80@evil.example/x`)", /fetch\(/],
    ["fetch(`http://127.0.0.1@evil.example/x`)", /fetch\(/],
    ["self.fetch('/a')", /bypasses/],
    ["globalThis['fetch']('/a')", /bypasses/],
    ["window[\"fetch\"]('/a')", /bypasses/],
    ["const f = fetch; f('https://x')", /aliased/],
    ["new EventSource('https://x/stream')", /EventSource/],
    ["server.listen(port)", /listens on something other than 127\.0\.0\.1/],
    ["navigator.sendBeacon('/x')", /sendBeacon/],
  ];
  for (const [code, pattern] of cases) assert.match(auditSource('x.mjs', code).join('\n'), pattern, code);
});

test('NFR-013: what the tool already does is allowed', () => {
  const fine = [
    ["fetch('/__ask', { method: 'POST' })", 'x.mjs'],
    ["await fetch(`http://127.0.0.1:${port}/__realizepr`)", 'x.mjs'],
    ["getSource('github').fetch({ repo, number })", 'x.mjs'],
    ["execFileSync('gh', args)", 'x.mjs'],
    ["execFileSync('git', ['-C', dir])", 'x.mjs'],
    ["const m = pattern.exec(content); const n = /a/.exec(text)", 'x.mjs'],
    ["spawn(command, args, { detached: true })", 'open.mjs'],
    ["spawn(process.execPath, [file], {})", 'bin/hub'],
    ["server.listen(candidate, '127.0.0.1', done)", 'server.mjs'],
    ["import http from 'node:http'", 'server.mjs'],
  ];
  for (const [code, file] of fine) assert.deepEqual(auditSource(file, code), [], code);
});

test('NFR-013: the package has no dependencies and no telemetry library', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.deepEqual(manifest.dependencies ?? {}, {});
  const text = sourceFiles().map((file) => fs.readFileSync(path.join(repoRoot, file), 'utf8')).join('\n');
  for (const name of ['posthog', 'sentry', 'mixpanel', 'segment.io', 'analytics-node', 'amplitude', 'google-analytics', 'datadog']) assert.ok(!text.toLowerCase().includes(name), name);
});

test('NFR-013: the docs state no telemetry and the four paths', () => {
  const privacy = fs.readFileSync(path.join(repoRoot, 'docs', 'PRIVACY.md'), 'utf8');
  assert.match(privacy, /no telemetry/i);
  for (const path of ['`gh`', 'AI command you configured', 'Your own CI steps', 'npm']) assert.ok(privacy.includes(path), path);
  assert.match(privacy, /four paths/);
  assert.match(privacy, /test\/network-audit\.test\.mjs/);
});
