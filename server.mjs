// The local review server shared by `serve`, `up` and `open` (COMP-007; FR-025, FR-028, NFR-009).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { isAllowedOrigin, isAllowedHost } from './server-guard.mjs';
import { writeState, removeState } from './server-state.mjs';
import { recordDecision } from './chat.mjs';
import * as src from './src.mjs';

const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
const plain = (res, code, text) => { res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }); res.end(text); };
const readBody = (req, limit = 200000) => new Promise((resolve, reject) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; if (raw.length > limit) { req.destroy(); reject(new Error('request too large')); } });
  req.on('end', () => resolve(raw));
  req.on('error', reject);
});

function listen(server, port, { autoPort }) {
  return new Promise((resolve, reject) => {
    const attempt = (candidate, left) => {
      const onError = (error) => {
        if (error.code === 'EADDRINUSE' && autoPort && left > 0) return attempt(candidate + 1, left - 1);
        reject(error);
      };
      server.once('error', onError);
      server.listen(candidate, '127.0.0.1', () => { server.removeListener('error', onError); resolve(server.address().port); });
    };
    attempt(port, 20);
  });
}

// idleMinutes > 0: stop after that long without a request (the `up` server). owner is what the log calls the process.
export async function startServer({ port, idleMinutes = 0, autoPort = false, onStop = () => {}, log = (line) => console.log(line) }) {
  const { config } = src;
  const clients = new Set();
  let ready = false, actualPort = port, lastActivity = Date.now(), lastWritten = 0;
  const startedAt = new Date().toISOString();

  const saveState = (force = false) => {
    if (!force && Date.now() - lastWritten < 1000) return;
    lastWritten = Date.now();
    try { writeState(config, { pid: process.pid, port: actualPort, started_at: startedAt, last_activity_at: new Date(lastActivity).toISOString() }); } catch { /* the state file is best effort */ }
  };
  const rebuild = () => { try { src.buildAll(); clients.forEach((res) => res.write('data: r\n\n')); log(`rebuilt ${new Date().toLocaleTimeString()}`); } catch (error) { console.error(error.message); } };
  const knownPr = (repo, pr) => src.lookupData(repo, pr) !== null;

  const handle = (req, res) => {
    if (req.url === '/__realizepr') return json(res, 200, { realizepr: true, project: config.projectRoot, pid: process.pid, port: actualPort });
    if (req.method === 'GET' && req.url === '/__chat') return json(res, 200, src.chatNotice());
    if (req.method === 'POST' && req.url === '/__chat/consent') {
      if (!isAllowedOrigin(req.headers.origin, actualPort, config.allowedOrigins)) return json(res, 403, { error: 'invalid origin' });
      readBody(req).then((raw) => {
        const { decision, provider } = JSON.parse(raw);
        recordDecision(config, { decision, provider });
        json(res, 200, src.chatNotice());
      }).catch((error) => json(res, 400, { error: error.message }));
      return;
    }
    if (req.method === 'POST' && req.url === '/__ask') {
      if (!isAllowedOrigin(req.headers.origin, actualPort, config.allowedOrigins)) return json(res, 403, { error: 'invalid origin' });
      readBody(req).then(async (raw) => {
        try {
          const { repo, pr, path: filePath, question, history } = JSON.parse(raw);
          if (!knownPr(repo, pr)) return json(res, 403, { error: 'PR is not in the data directory' });
          if (typeof question !== 'string' || !question.trim() || question.length > 4000) return json(res, 400, { error: 'invalid question' });
          json(res, 200, { answer: await src.askAbout({ repo, pr, filePath, question, history: Array.isArray(history) ? history : [] }) });
        } catch (error) { json(res, error.code === 'CONSENT' ? 403 : 500, { error: error.message, code: error.code }); }
      }).catch((error) => json(res, 400, { error: error.message }));
      return;
    }
    if (req.url === '/__reload') { res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }); clients.add(res); req.on('close', () => clients.delete(res)); return; }
    if (req.url.startsWith('/__file')) {
      const query = new URL(req.url, 'http://x').searchParams;
      const repo = query.get('repo'), pr = query.get('pr'), filePath = query.get('path');
      if (!knownPr(repo, pr)) return plain(res, 403, 'PR is not in the data directory');
      let view;
      try { view = src.fileView(repo, pr, filePath); } catch (error) { return plain(res, 500, error.message); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(view);
    }
    if (!ready) return plain(res, 503, 'building the pages; try again in a few seconds');
    let name;
    try { name = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html'; } catch { return plain(res, 400, 'bad request'); }
    const file = path.join(src.SITE, path.basename(name));
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return plain(res, 404, 'not found');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(file));
  };

  const server = http.createServer((req, res) => {
    // NFR-009: only local hosts (and configured origins) are answered
    if (!isAllowedHost(req.headers.host, actualPort, config.allowedOrigins)) return plain(res, 403, 'this host is not allowed; to open the pages through a proxy, add its origin to "allowedOrigins"');
    if (!req.url.startsWith('/__realizepr')) { lastActivity = Date.now(); saveState(); }
    try { handle(req, res); } catch (error) { console.error(error.message); if (!res.headersSent) plain(res, 500, 'internal error'); else res.end(); }
  });
  actualPort = await listen(server, port, { autoPort });
  saveState(true);

  let stopped = false, idleTimer = null;
  const watchers = [];
  const stop = (reason) => {
    if (stopped) return; stopped = true;
    clearInterval(idleTimer); watchers.forEach((watcher) => watcher.close());
    clients.forEach((res) => res.end());
    removeState(config, process.pid);
    server.close(); server.closeAllConnections?.();
    onStop(reason);
  };

  fs.mkdirSync(src.DATA, { recursive: true }); fs.mkdirSync(src.OPENED, { recursive: true });
  let timer;
  for (const folder of [src.DATA, src.OPENED]) watchers.push(fs.watch(folder, () => { clearTimeout(timer); timer = setTimeout(rebuild, 300); }));
  if (idleMinutes > 0) {
    const idleMs = idleMinutes * 60 * 1000;
    idleTimer = setInterval(() => { if (Date.now() - lastActivity >= idleMs) { log(`no activity for ${idleMinutes} minutes; stopping`); stop('idle'); } }, Math.max(200, Math.min(30000, idleMs / 4)));
  }
  rebuild(); ready = true;
  log(`http://127.0.0.1:${actualPort}  (watching ${path.relative(config.projectRoot, src.DATA) || '.'}/*.json)`);
  return { server, port: actualPort, stop, rebuild };
}
