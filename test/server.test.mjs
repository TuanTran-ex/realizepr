import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { isAllowedOrigin } from '../server-guard.mjs';
import { binHubPath, makeTempDir } from './helpers.mjs';

test('isAllowedOrigin accepts local origins on the right port and configured origins only', () => {
  assert.equal(isAllowedOrigin(undefined, 4173, []), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:4173', 4173, []), true);
  assert.equal(isAllowedOrigin('http://localhost:4173', 4173, []), true);
  assert.equal(isAllowedOrigin('http://localhost:9999', 4173, []), false);
  assert.equal(isAllowedOrigin('http://evil.example', 4173, []), false);
  assert.equal(isAllowedOrigin('https://my-pc.example.ts.net', 4173, ['https://my-pc.example.ts.net']), true);
});

const freePort = () => new Promise((resolve) => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });

async function waitForServer(port) {
  for (let attempt = 0; attempt < 50; attempt++) {
    try { await fetch(`http://127.0.0.1:${port}/`); return; } catch { await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  throw new Error('server did not start');
}

test('POST /__ask rejects a foreign origin and an unknown PR without running the chat command', async () => {
  const projectDir = makeTempDir('realizepr-server-');
  const markerFile = path.join(projectDir, 'ran.marker');
  const fakeChat = path.join(projectDir, 'fake-chat.sh');
  fs.writeFileSync(fakeChat, `#!/bin/sh\ntouch "${markerFile}"\necho answer\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(projectDir, 'realizepr.config.json'), JSON.stringify({ language: 'en', dataDir: 'data', outDir: 'site', cacheDir: 'cache', chat: { enabled: true, command: fakeChat, args: [] } }));
  fs.mkdirSync(path.join(projectDir, 'data'));
  fs.writeFileSync(path.join(projectDir, 'data', 'widgets-12.json'), JSON.stringify({ repo: 'acme/widgets', pr: 12 }));
  const port = await freePort();
  const server = spawn(process.execPath, [binHubPath, 'serve', String(port)], { cwd: projectDir, stdio: 'ignore' });
  try {
    await waitForServer(port);
    const ask = (origin, body) => fetch(`http://127.0.0.1:${port}/__ask`, { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify(body) });
    const known = { repo: 'acme/widgets', pr: 12, path: 'a.js', question: 'why?' };
    assert.equal((await ask('http://evil.example', known)).status, 403);
    assert.equal((await ask(undefined, { ...known, pr: 999 })).status, 403);
    assert.equal(fs.existsSync(markerFile), false);
  } finally { server.kill(); }
});
