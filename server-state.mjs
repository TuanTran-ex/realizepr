// State file of the local server (ENT-014, ADR-023, ADR-024): .realizepr/server.json, never committed.
import fs from 'node:fs';
import path from 'node:path';
import { ensureLocalIgnored } from './chat.mjs';

export const stateFile = (config) => path.join(config.projectRoot, '.realizepr', 'server.json');

export function readState(config) {
  try {
    const value = JSON.parse(fs.readFileSync(stateFile(config), 'utf8'));
    return Number.isInteger(value?.pid) && Number.isInteger(value?.port) ? value : null;
  } catch { return null; }
}

export function writeState(config, state) {
  ensureLocalIgnored(config);
  fs.writeFileSync(stateFile(config), JSON.stringify({ project_root: config.projectRoot, ...state }, null, 2) + '\n');
}

// only the process that wrote the file may remove it
export function removeState(config, pid) {
  const state = readState(config);
  if (state && state.pid === pid) fs.rmSync(stateFile(config), { force: true });
}

export function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

// ask whatever listens on the port whether it is a realizepr server, and of which project
export async function probe(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/__realizepr`, { signal: AbortSignal.timeout(1500) });
    const body = await response.json();
    return body?.realizepr === true ? body : null;
  } catch { return null; }
}

// a server of THIS project that is really running: a dead PID in the file is stale (ignored), and a port taken by
// another service, or by a server of another project, is not reusable (FR-026, FR-028)
export async function runningServer(config) {
  const state = readState(config);
  if (!state || !isAlive(state.pid)) return null;
  const answer = await probe(state.port);
  return answer && answer.pid === state.pid && answer.project === config.projectRoot ? state : null;
}
