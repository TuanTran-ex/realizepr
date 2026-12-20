// realizepr core: data JSON + gh diff -> static HTML. Zero dependencies.
import { execFileSync, spawn } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { buildGraph } from './graph.mjs';
import { loadConfig, CONFIG_NAME } from './config.mjs';
import { loadStrings, makeT, clientStrings } from './i18n.mjs';
import { SCHEMA_VERSION, checkReviewFile, checkPrNumber } from './schema.mjs';
import { registerSource, getSource } from './sources.mjs';
import { runBuiltListeners } from './plugins.mjs';
import { chatGate, fullCommand, consentNotice } from './chat.mjs';
import { scoreFiles, rankFiles, allScoresEqual, collectFlags } from './priority.mjs';
import { createHash } from 'node:crypto';

// Active config + strings. Re-run init() to switch project (the CLI calls it once at start).
export let config, ROOT, DATA, OPENED, SITE, CACHE, t, TEST_RE, CLIENT_STRINGS;
export function init(startDir = process.cwd()) {
  config = loadConfig(startDir);
  ROOT = config.toolRoot; DATA = config.dataDir; SITE = config.outDir; CACHE = config.cacheDir;
  // review files fetched by `realizepr open` live in the cache (never committed); the project's own data folder wins on a clash
  OPENED = path.join(CACHE, 'opened');
  const strings = loadStrings(config);
  t = makeT(strings); CLIENT_STRINGS = clientStrings(strings);
  TEST_RE = new RegExp(config.testPattern);
  return config;
}
init();

const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
const gh = (args) => {
  try { return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (error) {
    if (error.code === 'ENOENT') throw new Error('GitHub CLI (gh) not found. Install it from https://cli.github.com and run "gh auth login" (see: realizepr doctor).');
    throw error;
  }
};

// ---- PR facts (auto, zero tokens). Cached per head commit. ----
// data file of a review (looked up by repo + pr); null when none
export function listDataFiles() {
  const names = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder).filter((file) => file.endsWith('.json')) : []);
  const own = names(DATA);
  return [...own, ...names(OPENED).filter((file) => !own.includes(file))].sort();
}
export const dataPathOf = (name) => path.join(fs.existsSync(path.join(DATA, name)) || !fs.existsSync(path.join(OPENED, name)) ? DATA : OPENED, name);

export function lookupData(repo, number) {
  for (const name of listDataFiles()) {
    try { const data = JSON.parse(fs.readFileSync(dataPathOf(name), 'utf8')); if (data.repo === repo && String(data.pr) === String(number)) return data; } catch { /* skip */ }
  }
  return null;
}

// ---- git source: a review of `base...head` in a local clone, no GitHub needed. Data file: source "git", base, head, repoPath?, title? ----
const gitIn = (repoPath, args) => {
  try { return execFileSync('git', ['-C', repoPath, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (error) { throw new Error(`git ${args[0]} failed in ${repoPath}: ${String(error.stderr || error.message).trim().split('\n')[0]}`); }
};
const realPathOrSelf = (folder) => { try { return fs.realpathSync(folder); } catch { return folder; } };
const isInside = (root, folder) => { const relative = path.relative(root, folder); return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };

// repoPath comes from a data file, which anyone who opens a pull request can write. Git runs commands named in the
// config of the repository it is pointed at, so only a normal clone in a folder the owner chose is read.
function resolveRepoPath(requested) {
  const folder = realPathOrSelf(path.resolve(config.projectRoot, requested || '.'));
  const roots = [config.projectRoot, ...config.allowedRepoPaths.map((entry) => path.resolve(config.projectRoot, entry))].map(realPathOrSelf);
  if (!roots.some((root) => isInside(root, folder))) throw new Error(`repoPath "${requested}" is outside the project; to allow it, add it to "allowedRepoPaths" in ${CONFIG_NAME}`);
  // a repository committed as ordinary files cannot contain a ".git" folder, so its git data is somewhere else
  const gitDir = gitIn(folder, ['rev-parse', '--absolute-git-dir']).trim();
  if (!gitDir.split(/[\\/]/).includes('.git')) throw new Error(`${folder} is not a normal git clone (its git data is not in a .git folder); refused`);
  return folder;
}

function fetchGit(data) {
  const repoPath = resolveRepoPath(data.repoPath);
  const baseRef = String(data.base || 'main'), headRef = String(data.head || 'HEAD');
  for (const [field, ref] of [['base', baseRef], ['head', headRef]]) if (ref.startsWith('-')) throw new Error(`${field} "${ref}" must not start with "-"`);
  const head = gitIn(repoPath, ['rev-parse', '--verify', `${headRef}^{commit}`]).trim();
  const mergeBase = gitIn(repoPath, ['merge-base', baseRef, head]).trim();
  const files = parseDiff(gitIn(repoPath, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', mergeBase, head]));
  const commits = gitIn(repoPath, ['log', '--format=%H', `${mergeBase}..${head}`]).split('\n').filter(Boolean);
  const title = data.title || gitIn(repoPath, ['log', '-1', '--format=%s', head]).trim();
  const headCommittedAt = gitIn(repoPath, ['log', '-1', '--format=%cI', head]).trim();
  const meta = { number: data.pr, title, url: null, headRefOid: head, baseRefName: baseRef, headRefName: headRef, state: 'LOCAL', commits, headCommittedAt,
    additions: files.reduce((sum, file) => sum + file.add, 0), deletions: files.reduce((sum, file) => sum + file.del, 0), source: 'git', repoPath };
  return { meta, files };
}

function fetchGithub({ repo, number }) {
  const meta = JSON.parse(gh(['pr', 'view', String(number), '--repo', repo, '--json',
    'number,title,url,headRefOid,baseRefName,headRefName,additions,deletions,state,commits']));
  meta.headCommittedAt = meta.commits?.at(-1)?.committedDate ?? null;
  fs.mkdirSync(CACHE, { recursive: true });
  const cacheFile = path.join(CACHE, `${repo.replace('/', '__')}-${number}-${meta.headRefOid}.diff`);
  let diff;
  if (fs.existsSync(cacheFile)) diff = fs.readFileSync(cacheFile, 'utf8');
  else { diff = gh(['pr', 'diff', String(number), '--repo', repo]); fs.writeFileSync(cacheFile, diff); }
  return { meta, files: parseDiff(diff) };
}

registerSource('github', { fetch: fetchGithub });
registerSource('git', { fetch: ({ data }) => fetchGit(data) });

export function fetchPr(repo, number) {
  const data = lookupData(repo, number);
  return getSource(data?.source || 'github').fetch({ repo, number, data });
}

export function parseDiff(diffText) {
  const files = [];
  let current = null;
  for (const line of diffText.split('\n')) {
    const header = line.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (header) { current = { path: header[2], add: 0, del: 0, lines: [] }; files.push(current); continue; }
    if (!current) continue;
    if (/^new file/.test(line) && !current.lines.length) current.isNew = true;
    if (/^(index |--- |\+\+\+ |new file|deleted file|similarity|rename )/.test(line) && !current.lines.length) continue;
    if (line.startsWith('+')) current.add++;
    else if (line.startsWith('-')) current.del++;
    current.lines.push(line);
  }
  return files;
}

// ---- rendering ----
const isTest = (filePath) => TEST_RE.test(filePath);
const globToRegex = (glob) => new RegExp('^' + glob.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
const matches = (filePath, patterns) => patterns.some((pattern) => globToRegex(pattern).test(filePath));

const KEYWORDS = 'import|from|export|default|const|let|var|function|return|if|else|for|while|switch|case|break|continue|new|class|extends|implements|interface|type|enum|async|await|try|catch|finally|throw|public|private|protected|readonly|static|this|null|undefined|true|false|void|typeof|instanceof|in|of|as|private|abstract|constructor|get|set';
const TOKEN = new RegExp(`(\\/\\/.*$|\\/\\*.*?\\*\\/)|("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)|\\b(${KEYWORDS})\\b|\\b(\\d[\\d_.]*)\\b`, 'g');
function highlight(code) {
  let out = '', last = 0, match;
  TOKEN.lastIndex = 0;
  while ((match = TOKEN.exec(code))) {
    out += esc(code.slice(last, match.index));
    const cls = match[1] ? 'c' : match[2] ? 's' : match[3] ? 'k' : 'n';
    out += `<span class="t${cls}">${esc(match[0])}</span>`;
    last = match.index + match[0].length;
  }
  return out + esc(code.slice(last));
}
// highlight a line; optionally wrap the changed middle part (common prefix/suffix removed) in <mark>
function codeCell(text, other) {
  if (other == null || !text || !other) return highlight(text) || ' ';
  let pre = 0; const max = Math.min(text.length, other.length);
  while (pre < max && text[pre] === other[pre]) pre++;
  let suf = 0;
  while (suf < max - pre && text[text.length - 1 - suf] === other[other.length - 1 - suf]) suf++;
  const mid = text.slice(pre, text.length - suf);
  if (!mid.trim() || (pre === 0 && suf === 0)) return highlight(text);
  return highlight(text.slice(0, pre)) + `<mark>${highlight(mid)}</mark>` + highlight(text.slice(text.length - suf));
}

// raw diff lines -> [{kind:'hunk',text} | {kind:'ctx',old,new,text} | {kind:'chg',dels:[{no,text}],adds:[{no,text}]}]
function toBlocks(lines) {
  const blocks = []; let oldNo = 0, newNo = 0, chg = null;
  const flush = () => { if (chg) { blocks.push(chg); chg = null; } };
  for (const line of lines) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/);
    if (hunk) { flush(); oldNo = +hunk[1]; newNo = +hunk[2]; blocks.push({ kind: 'hunk', text: hunk[3], from: newNo }); continue; }
    if (line.startsWith('\\')) continue;
    if (line.startsWith('-')) { (chg ||= { kind: 'chg', dels: [], adds: [] }).dels.push({ no: oldNo++, text: line.slice(1) }); }
    else if (line.startsWith('+')) { (chg ||= { kind: 'chg', dels: [], adds: [] }).adds.push({ no: newNo++, text: line.slice(1) }); }
    else { flush(); blocks.push({ kind: 'ctx', old: oldNo++, new: newNo++, text: line.slice(1) }); }
  }
  flush();
  return blocks;
}

function renderDiff(file) {
  const blocks = toBlocks(file.lines);
  const uni = [], split = [];
  for (const block of blocks) {
    if (block.kind === 'hunk') {
      const label = `<td colspan="2" class="ln"></td><td class="hk" colspan="2">${t('diff.hunk', { n: block.from })}${block.text ? ' · ' + esc(block.text) : ''}</td>`;
      uni.push(`<tr class="hunk">${label}</tr>`);
      split.push(`<tr class="hunk"><td class="hk" colspan="4">${t('diff.hunk', { n: block.from })}${block.text ? ' · ' + esc(block.text) : ''}</td></tr>`);
    } else if (block.kind === 'ctx') {
      const code = highlight(block.text) || ' ';
      uni.push(`<tr><td class="ln">${block.old}</td><td class="ln">${block.new}</td><td class="cd">${code}</td></tr>`);
      split.push(`<tr><td class="ln">${block.old}</td><td class="cd">${code}</td><td class="ln">${block.new}</td><td class="cd">${code}</td></tr>`);
    } else {
      const { dels, adds } = block;
      dels.forEach((del, i) => uni.push(`<tr class="del"><td class="ln">${del.no}</td><td class="ln"></td><td class="cd"><b>−</b>${codeCell(del.text, adds[i]?.text)}</td></tr>`));
      adds.forEach((add, i) => uni.push(`<tr class="add"><td class="ln"></td><td class="ln">${add.no}</td><td class="cd"><b>+</b>${codeCell(add.text, dels[i]?.text)}</td></tr>`));
      for (let i = 0; i < Math.max(dels.length, adds.length); i++) {
        const del = dels[i], add = adds[i];
        split.push(`<tr><td class="ln${del ? ' del' : ''}">${del?.no ?? ''}</td><td class="cd${del ? ' del' : ' empty'}">${del ? codeCell(del.text, add?.text) : ''}</td><td class="ln${add ? ' add' : ''}">${add?.no ?? ''}</td><td class="cd${add ? ' add' : ' empty'}">${add ? codeCell(add.text, del?.text) : ''}</td></tr>`);
      }
    }
  }
  return `<div class="code u"><table>${uni.join('')}</table></div><div class="code s"><table class="split">${split.join('')}</table></div>`;
}

export function fileContentFor({ repo, meta, file }) {
  const filePath = file.path;
  if (meta.source === 'git') { try { return gitIn(meta.repoPath, ['show', `${meta.headRefOid}:${filePath}`]); } catch { return null; } }
  const cacheFile = path.join(CACHE, `${repo.replace('/', '__')}-${meta.headRefOid}-${filePath.replace(/\//g, '__')}`);
  if (fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile, 'utf8');
  try {
    const content = gh(['api', '-H', 'Accept: application/vnd.github.raw', `repos/${repo}/contents/${filePath}?ref=${meta.headRefOid}`]);
    fs.writeFileSync(cacheFile, content);
    return content;
  } catch { return null; }
}

export function fileContent(repo, number, filePath) {
  const { meta, files } = fetchPr(repo, number);
  const file = files.find((entry) => entry.path === filePath);
  if (!file) throw new Error(t('err.fileNotInPr'));
  return { meta, file, content: fileContentFor({ repo, meta, file }) };
}

// the consent notice for the page: full command, provider, data sent and how to turn chat off (FR-012)
export const chatNotice = () => consentNotice(config, t('chat.system', { language: t('meta.languageName') }));

// ---- ask the configured chat command about one file (default: headless claude CLI, no tools, neutral cwd) ----
export function askAbout({ repo, pr, filePath, question, history = [] }) {
  const chat = config.chat;
  // nothing is sent before this person agreed to the command that will run (FR-012, FR-013)
  const gate = chatGate(config);
  if (gate.state === 'disabled') return Promise.reject(new Error(t('err.chatDisabled')));
  if (gate.state === 'not-configured') return Promise.reject(Object.assign(new Error(t('err.chatNotConfigured')), { code: 'NOT_CONFIGURED' }));
  if (gate.state !== 'ready') return Promise.reject(Object.assign(new Error(t('err.chatConsent')), { code: 'CONSENT' }));
  const { meta, file, content } = fileContent(repo, pr, filePath);
  const cut = (text, limit) => (text.length > limit ? text.slice(0, limit) + '\n…(truncated)' : text);
  const prompt = [
    `PR #${pr} in ${repo}: ${meta.title}`,
    `File: ${filePath} (+${file.add}/-${file.del})`,
    '--- FILE DIFF ---', cut(file.lines.join('\n'), 40000),
    '--- FILE CONTENT AFTER THE CHANGE ---', content == null ? '(file deleted in the PR)' : cut(content, 40000),
    '--- PREVIOUS CONVERSATION ---',
    ...history.slice(-8).map((turn) => `${turn.role === 'user' ? 'User' : 'Assistant'}: ${String(turn.text).slice(0, 4000)}`),
    '--- CURRENT QUESTION ---', question,
  ].join('\n');
  const system = t('chat.system', { language: t('meta.languageName') });
  const [command, ...args] = fullCommand(gate.provider, config, system);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(Object.assign(new Error(t('err.chatTimeout', { seconds: chat.timeoutSeconds })), { code: 'TIMEOUT' })); }, chat.timeoutSeconds * 1000);
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    // FR-014: a missing command is explained with the fix, not with a raw system error
    child.on('error', (error) => { clearTimeout(timer); reject(error.code === 'ENOENT' ? Object.assign(new Error(t('err.chatMissing', { command })), { code: 'MISSING' }) : error); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 && out.trim() ? resolve(out.trim()) : reject(new Error(err.trim().split('\n')[0] || t('err.chatExit', { command, code }))); });
    // a command may exit without reading the prompt; its exit code, reported above, says what went wrong
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

// ---- full file view (on demand, zero tokens): content at PR head commit, changed lines marked ----
export function renderFullFile({ meta, file, content }) {
  if (content == null) return `<p class="note">${t('full.deleted')}</p>`;
  const added = new Set();
  for (const block of toBlocks(file.lines)) if (block.kind === 'chg') block.adds.forEach((add) => added.add(add.no));
  const lines = content.split('\n'); if (lines.at(-1) === '') lines.pop();
  const CONTEXT = 6, MAX = 6000;
  const near = new Array(lines.length + 2).fill(false);
  for (const no of added) for (let k = no - CONTEXT; k <= no + CONTEXT; k++) if (k >= 1 && k <= lines.length) near[k] = true;
  const rows = []; let group = 0;
  for (let no = 1; no <= Math.min(lines.length, MAX); no++) {
    const isAdd = added.has(no);
    if (!isAdd && !near[no] && added.size) {
      let end = no; while (end < lines.length && !near[end + 1] && !added.has(end + 1)) end++;
      if (end - no + 1 > 3) {
        const id = group++;
        rows.push(`<tr class="foldrow" data-g="${id}"><td class="ln"></td><td class="hk">${t('full.fold', { n: end - no + 1 })}</td></tr>`);
        for (let k = no; k <= end; k++) rows.push(`<tr class="h" data-g="${id}"><td class="ln">${k}</td><td class="cd">${highlight(lines[k - 1]) || ' '}</td></tr>`);
        no = end; continue;
      }
    }
    rows.push(`<tr class="${isAdd ? 'add' : ''}"><td class="ln">${no}</td><td class="cd">${isAdd ? '<b>+</b>' : ''}${highlight(lines[no - 1]) || ' '}</td></tr>`);
  }
  const more = lines.length > MAX ? `<p class="note">${t('full.more', { max: MAX, total: lines.length })}</p>` : '';
  return `<p class="note">${t('full.note', { sha: meta.headRefOid.slice(0, 7) })}</p><div class="code"><table class="full">${rows.join('')}</table></div>${more}`;
}

export function fileView(repo, number, filePath) {
  return renderFullFile(fileContent(repo, number, filePath));
}

const TEST_START = /^\s*(?:describe|it|test)(?:\.\w+)*\b/;
const INLINE_TITLE = /\b(?:describe|it|test)(?:\.\w+)*\(\s*(['"`])/;
const EACH_TITLE = /\)\(\s*(['"`])((?:\\.|(?!\1).)*)\1/;
// raw diff lines -> flat entries {kind: add|del|ctx, no, text}
function flatEntries(lines) {
  const entries = []; let oldNo = 0, newNo = 0;
  for (const line of lines) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
    if (hunk) { oldNo = +hunk[1]; newNo = +hunk[2]; continue; }
    if (line.startsWith('\\')) continue;
    if (line.startsWith('-')) entries.push({ kind: 'del', no: oldNo++, text: line.slice(1) });
    else if (line.startsWith('+')) entries.push({ kind: 'add', no: newNo++, text: line.slice(1) });
    else entries.push({ kind: 'ctx', no: newNo++, text: line.slice(1) }), oldNo++;
  }
  return entries;
}

function renderSpecSummary(file) {
  const entries = flatEntries(file.lines);
  const rows = []; const counts = { add: 0, del: 0 }; const taken = new Set();
  const row = (kind, no, text, extra = '') => `<tr class="${kind}"><td class="ln">${kind === 'del' ? no : ''}</td><td class="ln">${kind === 'add' ? no : ''}</td><td class="cd"><b>${kind === 'add' ? '+' : '−'}</b>${highlight(text)}${extra}</td></tr>`;
  entries.forEach((entry, index) => {
    if (entry.kind === 'ctx' || taken.has(index) || !TEST_START.test(entry.text)) return;
    counts[entry.kind]++;
    if (INLINE_TITLE.test(entry.text)) { rows.push(row(entry.kind, entry.no, entry.text.trimEnd())); return; }
    // multi-line header (e.g. it.each([...])('title', ...)): gather lines of the same side until the title line
    const group = [entry]; let title = null;
    for (let next = index + 1; next < entries.length && group.length < 24; next++) {
      const candidate = entries[next];
      if (candidate.kind !== 'ctx' && candidate.kind !== entry.kind) continue;
      group.push(candidate); if (candidate.kind === entry.kind) taken.add(next);
      const found = candidate.text.match(EACH_TITLE);
      if (found) { title = found[2]; break; }
    }
    const indent = Math.min(...group.map((line) => line.text.search(/\S|$/)));
    group.forEach((line, k) => rows.push(row(entry.kind, line.no, line.text.slice(indent).trimEnd(), k === group.length - 1 && title ? '' : '')));
    if (title) rows.push(`<tr class="purpose"><td class="ln"></td><td class="ln"></td><td class="cd"><span class="pl">${t('spec.purpose')}</span> ${esc(title)}</td></tr>`);
  });
  const head = `<p class="note">${t('spec.head', { add: counts.add, del: counts.del })}</p>`;
  return `<div class="specsum">${head}${rows.length ? `<div class="code"><table>${rows.join('')}</table></div>` : `<p class="note">${t('spec.none')}</p>`}</div>`;
}

// Set only while a static page is rendered: { repo, meta, usedBytes }.
let staticRender = null;
const chatEnabled = () => config.chat.enabled && !staticRender;

function fullViewBox(file) {
  if (!staticRender) return '<div class="fullview"></div>';
  const content = fileContentFor({ repo: staticRender.repo, meta: staticRender.meta, file });
  const bytes = content == null ? 0 : Buffer.byteLength(content);
  const { embedMaxKbPerFile, embedMaxKbTotal } = config.static;
  const tooLarge = content != null && (bytes > embedMaxKbPerFile * 1024 || staticRender.usedBytes + bytes > embedMaxKbTotal * 1024);
  if (!tooLarge) staticRender.usedBytes += bytes;
  const inner = tooLarge ? `<p class="note">${t('full.tooLarge', { kb: Math.ceil(bytes / 1024) })}</p>` : renderFullFile({ meta: staticRender.meta, file, content });
  return `<div class="fullview" data-loaded="1">${inner}</div>`;
}

const fileAnchor = (filePath) => `f-${createHash('sha1').update(filePath).digest('hex').slice(0, 10)}`;

function renderFile(file, info, storageKey) {
  const spec = isTest(file.path);
  const slash = file.path.lastIndexOf('/');
  const dir = slash >= 0 ? file.path.slice(0, slash + 1) : '', name = file.path.slice(slash + 1);
  const what = spec ? '' : info?.what ? `<span class="what">${esc(info.what)}</span>` : `<span class="what warn">${t('file.noWhat')}</span>`;
  const look = !spec && info?.look ? `<p class="look"><b>${t('file.look')}</b> ${esc(info.look)}</p>` : '';
  const tools = `<div class="ftools">${spec ? `<button class="specbtn">${t('btn.fullDiff')}</button>` : ''}<button class="fvbtn" data-path="${esc(file.path)}">${t('btn.fullFile')}</button>${chatEnabled() ? `<button class="askbtn" data-path="${esc(file.path)}">${t('btn.ask')}</button>` : ''}</div>`;
  return `<details class="file" id="${fileAnchor(file.path)}" data-path="${esc(file.path)}"${spec ? ' data-spec="1"' : ''}>
  <summary><label class="tick" onclick="event.stopPropagation()"><input type="checkbox" data-k="${esc(storageKey + ':' + file.path)}" aria-label="${t('file.read')}"></label>
    <span class="fmain"><span class="path"><span class="dir">${esc(dir)}</span><b>${esc(name)}</b></span>${what}</span>
    <span class="stat"><b class="a">+${file.add}</b> <b class="d">-${file.del}</b>${spec ? ` <i>${t('file.tagTest')}</i>` : ''}</span></summary>
  ${look}${spec ? renderSpecSummary(file) : ''}${tools}<div class="dv">${renderDiff(file)}</div>${fullViewBox(file)}</details>`;
}

// ---- review guide: reading order, checks, auto-laid-out diagram ----
const NODE_STATES = new Set(['new', 'changed', 'ctx', 'decision', 'removed']);
function renderDiagram(diagram, id = 'd') {
  const nodes = diagram.nodes || [];
  const edges = (diagram.edges || []).map((edge) => Array.isArray(edge) ? { from: edge[0], to: edge[1], label: edge[2], kind: edge[3] } : edge);
  const layer = new Map(nodes.map((node) => [node.id, 0]));
  for (let pass = 0; pass < nodes.length; pass++) for (const edge of edges) if (layer.has(edge.from) && layer.has(edge.to)) layer.set(edge.to, Math.max(layer.get(edge.to), layer.get(edge.from) + 1));
  const columns = []; nodes.forEach((node) => (columns[layer.get(node.id)] ||= []).push(node));
  // reduce crossings: alternate barycenter sweeps
  const indexIn = (col, nodeId) => col.findIndex((node) => node.id === nodeId);
  const sweep = (forward) => {
    for (const ci of forward ? [...columns.keys()] : [...columns.keys()].reverse()) {
      const col = columns[ci]; if (!col) continue;
      const score = new Map(col.map((node, index) => {
        const linked = edges.filter((edge) => (forward ? edge.to : edge.from) === node.id).map((edge) => forward ? edge.from : edge.to)
          .map((otherId) => { const other = columns[layer.get(otherId)]; return other ? indexIn(other, otherId) : -1; }).filter((position) => position >= 0);
        return [node.id, linked.length ? linked.reduce((sum, value) => sum + value, 0) / linked.length : index];
      }));
      col.sort((a, b) => score.get(a.id) - score.get(b.id));
    }
  };
  for (let round = 0; round < 3; round++) { sweep(false); sweep(true); }

  const H = 40, GY = 22, PAD = 8;
  const colW = columns.map((col) => Math.min(250, Math.max(130, Math.max(0, ...(col || []).map((node) => node.label.length)) * 7 + 32)));
  // each distinct label is drawn once per target (4 arrows saying the same thing is noise)
  const labelOwner = new Map();
  for (const edge of edges) if (edge.label) { const key = edge.to + '|' + edge.label; (labelOwner.get(key) || labelOwner.set(key, []).get(key)).push(edge); }
  const shown = new Set([...labelOwner.values()].map((group) => group[Math.floor((group.length - 1) / 2)]));
  const gaps = columns.map((col, ci) => Math.min(240, Math.max(64, Math.max(0, ...edges.filter((edge) => layer.get(edge.from) === ci && shown.has(edge)).map((edge) => edge.label.length)) * 6.2 + 44)));
  const colX = []; columns.forEach((_, ci) => { colX[ci] = ci === 0 ? PAD : colX[ci - 1] + colW[ci - 1] + gaps[ci - 1]; });
  const rows = Math.max(...columns.map((col) => col?.length || 0), 1);
  const pos = new Map();
  columns.forEach((col, ci) => (col || []).forEach((node, ri) => pos.set(node.id, { x: colX[ci], w: colW[ci], y: PAD + ri * (H + GY) + ((rows - col.length) * (H + GY)) / 2 })));
  const width = colX[colX.length - 1] + colW[colW.length - 1] + PAD, height = PAD * 2 + rows * (H + GY) - GY;

  const kindOf = (edge) => (edge.kind === 'bad' || edge.kind === 'good' ? edge.kind : 'plain');
  const lines = edges.map((edge) => {
    const from = pos.get(edge.from), to = pos.get(edge.to); if (!from || !to) return '';
    const x1 = from.x + from.w, y1 = from.y + H / 2, x2 = to.x, y2 = to.y + H / 2, mx = (x1 + x2) / 2, kind = kindOf(edge);
    return `<path d="M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2 - 4} ${y2}" class="edge ${kind}" marker-end="url(#${id}-${kind})"/>`;
  }).join('');
  const labels = edges.filter((edge) => edge.label && shown.has(edge)).map((edge) => {
    const from = pos.get(edge.from), to = pos.get(edge.to); if (!from || !to) return '';
    const x1 = from.x + from.w, x2 = to.x, y1 = from.y + H / 2, y2 = to.y + H / 2, kind = kindOf(edge);
    const members = labelOwner.get(edge.to + '|' + edge.label); const ys = members.map((member) => pos.get(member.from).y + H / 2);
    const cx = (x1 + x2) / 2, cy = members.length > 1 ? (Math.min(...ys) + Math.max(...ys)) / 2 * 0.35 + y2 * 0.65 : (y1 + y2) / 2;
    const w = edge.label.length * 6.1 + 16;
    return `<g class="elab ${kind}"><rect x="${cx - w / 2}" y="${cy - 10}" width="${w}" height="20" rx="10"/><text x="${cx}" y="${cy + 4}" text-anchor="middle">${esc(edge.label)}</text></g>`;
  }).join('');
  const boxes = nodes.map((node) => { const at = pos.get(node.id); const state = NODE_STATES.has(node.state) ? node.state : 'ctx';
    return `<g class="n ${state}"><rect x="${at.x}" y="${at.y}" width="${at.w}" height="${H}" rx="${state === 'decision' ? 20 : 7}"/><text x="${at.x + at.w / 2}" y="${at.y + H / 2 + 4.5}" text-anchor="middle">${esc(node.label)}</text></g>`; }).join('');
  const marker = (kind) => `<marker id="${id}-${kind}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="arrow ${kind}"/></marker>`;
  return `<div class="dwrap"><svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="max-width:none" role="img" aria-label="${t('guide.diagramAria')}"><defs>${marker('plain')}${marker('bad')}${marker('good')}</defs>${lines}${boxes}${labels}</svg></div>`;
}

function legendFor(graphs) {
  const states = new Set(), kinds = new Set();
  for (const graph of graphs) { (graph.nodes || []).forEach((node) => states.add(node.state || 'ctx')); (graph.edges || []).forEach((edge) => kinds.add(Array.isArray(edge) ? edge[3] : edge.kind)); }
  const items = [['new', t('legend.new'), states.has('new')], ['changed', t('legend.changed'), states.has('changed')], ['decision', t('legend.decision'), states.has('decision')],
    ['bad', t('legend.bad'), kinds.has('bad')], ['good', t('legend.good'), kinds.has('good')]].filter((item) => item[2]);
  return items.length ? `<div class="legend">${items.map(([cls, text]) => `<span><i class="lg ${cls}"></i>${text}</span>`).join('')}</div>` : '';
}

function renderDiagrams(diagram) {
  if (diagram.before && diagram.after) {
    const panel = (kind, title, graph, id) => `<div class="dpanel ${kind}"><div class="dhead"><b>${title}</b>${graph.caption ? `<span>${esc(graph.caption)}</span>` : ''}</div>${renderDiagram(graph, id)}</div>`;
    return panel('before', t('guide.before'), diagram.before, 'bf') + panel('after', t('guide.after'), diagram.after, 'af') + legendFor([diagram.before, diagram.after]);
  }
  return renderDiagram(diagram, 'one') + legendFor([diagram]);
}

function renderGuide(guide) {
  if (!guide) return '';
  const list = (items, ordered) => items?.length ? `<${ordered ? 'ol' : 'ul'}>${items.map((item) => `<li>${esc(item)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>` : '';
  const ba = guide.beforeAfter && !(guide.diagram?.before && guide.diagram?.after) ? `<div class="ba"><div><b>${t('guide.before')}</b><p>${esc(guide.beforeAfter.before)}</p></div><div><b>${t('guide.after')}</b><p>${esc(guide.beforeAfter.after)}</p></div></div>` : '';
  return `<section class="card guide"><header><span class="tag">${t('guide.tag')}</span><h2>${t('guide.title')}</h2></header>
  ${guide.glossary?.length ? `<div><h3>${t('guide.glossary')}</h3><dl class="gloss">${guide.glossary.map((entry) => `<dt>${esc(entry.term)}</dt><dd>${esc(entry.meaning)}</dd>`).join('')}</dl></div>` : ''}
  ${guide.diagram ? `<div class="diagrams"><h3>${t('guide.diagram')}</h3>${renderDiagrams(guide.diagram)}</div>` : ''}
  ${ba}
  ${guide.reading?.length ? `<div><h3>${t('guide.reading')}</h3>${list(guide.reading, true)}</div>` : ''}
  ${guide.checks?.length ? `<div><h3>${t('guide.checks')}</h3>${list(guide.checks)}</div>` : ''}
  ${guide.outOfScope?.length ? `<div><h3>${t('guide.outOfScope')}</h3>${list(guide.outOfScope)}</div>` : ''}</section>`;
}

// When the review file was last committed: a CI sidecar "<file>.committed" (the data file is copied there
// without history), else git history of the file; null when unknown (an uncommitted file counts as fresh).
export function reviewFileTime(name) {
  const folder = path.dirname(dataPathOf(name));
  const sidecar = path.join(folder, `${name}.committed`);
  try {
    if (fs.existsSync(sidecar)) { const text = fs.readFileSync(sidecar, 'utf8').trim(); return Number.isNaN(Date.parse(text)) ? null : text; }
    if (folder !== DATA) return null;
    const text = execFileSync('git', ['-C', DATA, 'log', '-1', '--format=%cI', '--', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return text || null;
  } catch { return null; }
}

// FR-003: two signals, neither ever fails CI. changedFiles without any explanation are listed.
export function staleness({ headCommittedAt, reviewCommittedAt, unmentioned }) {
  const head = Date.parse(headCommittedAt), review = Date.parse(reviewCommittedAt);
  const newerCommit = Number.isFinite(head) && Number.isFinite(review) && head > review;
  return { stale: newerCommit || unmentioned.length > 0, newerCommit, unmentioned };
}

function renderReadFirst(scored) {
  if (!scored.length) return '';
  const alike = scored.length > 1 && allScoresEqual(scored);
  const reasonText = (reason) => t(reason.key, reason.vars);
  const items = scored.map((entry) => `<li${entry.flagged && !alike ? ' class="flagged"' : ''}><a href="#${fileAnchor(entry.path)}" class="goto"><code>${esc(entry.path)}</code></a>${alike || !entry.reasons.length ? '' : ` <span class="why">${entry.reasons.map((reason) => esc(reasonText(reason))).join(' · ')}</span>`}</li>`).join('');
  return `<section class="card readfirst" id="readfirst"><header>${alike ? '' : `<span class="tag">${t('prio.tag')}</span>`}<h2>${t('prio.title')}</h2></header>
    <p class="sub">${alike ? t('prio.same') : t('prio.sub')}</p><${alike ? 'ul' : 'ol'} class="prio">${items}</${alike ? 'ul' : 'ol'}></section>`;
}

export function renderReview(data, pr, options = {}) {
  staticRender = options.static ? { repo: data.repo, meta: pr.meta, usedBytes: 0 } : null;
  try { return renderReviewPage(data, pr, options); } finally { staticRender = null; }
}

function renderReviewPage(data, pr, options = {}) {
  const key = `${data.repo}#${data.pr}`;
  const byPath = new Map(pr.files.map((file) => [file.path, file]));
  const used = new Set();
  const skipPatterns = (data.skip || []).map((entry) => entry.match);
  const notes = data.notes || {};

  const infoFor = new Map();
  const decisionOf = new Map();
  const claim = (entries) => {
    const specs = entries.map((entry) => (typeof entry === 'string' ? { match: entry } : entry));
    return pr.files.filter((file) => !used.has(file.path) && matches(file.path, specs.map((spec) => spec.match))).map((file) => {
      used.add(file.path);
      const hit = specs.find((spec) => matches(file.path, [spec.match]));
      infoFor.set(file.path, { what: hit.what || notes[file.path], look: hit.look });
      decisionOf.set(file.path, currentDecision);
      return file;
    });
  };

  let currentDecision = null;
  const decisionsHtml = (data.decisions || []).map((decision, index) => {
    currentDecision = index;
    const files = claim(decision.files || []).sort((a, b) => Number(isTest(a.path)) - Number(isTest(b.path)));
    return `<section class="card"><header><span class="tag">${t('decision.tag', { n: index + 1 })}</span><h2>${esc(decision.title)}</h2></header>
      ${decision.why ? `<p>${esc(decision.why)}</p>` : ''}
      ${decision.before || decision.after ? `<div class="ba">${decision.before ? `<div><b>${t('guide.before')}</b><p>${esc(decision.before)}</p></div>` : ''}${decision.after ? `<div><b>${t('guide.after')}</b><p>${esc(decision.after)}</p></div>` : ''}</div>` : ''}
      ${decision.ask ? `<p class="ask"><b>${t('decision.ask')}</b> ${esc(decision.ask)}</p>` : ''}
      ${files.length ? `<div class="files">${files.map((file) => renderFile(file, infoFor.get(file.path), key)).join('')}</div>` : `<p class="sub">${t('decision.noFiles')}</p>`}
      <div class="verdict" data-k="${esc(key)}:d${index}"><button data-v="ok">${t('verdict.ok')}</button><button data-v="ask">${t('verdict.fix')}</button><input placeholder="${t('verdict.note')}"></div></section>`;
  }).join('');

  const skipFiles = pr.files.filter((file) => !used.has(file.path) && matches(file.path, skipPatterns));
  skipFiles.forEach((file) => used.add(file.path));
  const rest = pr.files.filter((file) => !used.has(file.path));
  const skipReason = (file) => (data.skip || []).find((entry) => matches(file.path, [entry.match]))?.reason || '';

  const restHtml = rest.length ? `<section class="card" data-ungrouped="1"><header><span class="tag">${t('rest.tag')}</span><h2>${t('rest.title', { n: rest.length })}</h2></header>
    <p class="sub">${t('rest.sub')}</p><div class="files">${rest.map((file) => renderFile(file, { what: notes[file.path] }, key)).join('')}</div></section>` : '';
  const skipHtml = skipFiles.length ? `<details class="card skip"><summary><h2 style="display:inline">${t('skip.title', { n: skipFiles.length })}</h2></summary>
    ${skipFiles.map((file) => `<p id="${fileAnchor(file.path)}"><code>${esc(file.path)}</code> <span class="stat"><b class="a">+${file.add}</b> <b class="d">-${file.del}</b></span> — ${esc(skipReason(file))}</p>`).join('')}</details>` : '';

  // FR-006..FR-008: every file scored by rule, listed highest first with the reason for each
  const flags = collectFlags(data.decisions, pr.files.map((file) => file.path), (filePath, pattern) => matches(filePath, [pattern]));
  const scored = rankFiles(scoreFiles({ files: pr.files, weights: config.priority.weights, flags, testRe: TEST_RE }));
  const readFirstHtml = renderReadFirst(scored);

  const total = (data.decisions || []).length;
  const graphFiles = pr.files.filter((file) => !isTest(file.path) && !skipFiles.includes(file));
  const graph = buildGraph({ t, files: graphFiles, decisionOf, titles: (data.decisions || []).map((d) => d.title),
    whatOf: new Map([...infoFor].map(([filePath, info]) => [filePath, info.what])), relations: data.relations || [],
    getContent: (filePath) => { try { return fileContent(data.repo, data.pr, filePath).content; } catch { return null; } } });
  // an explanation exists when a decision claims the file or notes mention it; skipped files are covered by their reason
  const unmentioned = rest.filter((file) => !notes[file.path]).map((file) => file.path);
  const stale = staleness({ headCommittedAt: pr.meta.headCommittedAt, reviewCommittedAt: options.reviewCommittedAt, unmentioned });
  const staleHtml = stale.stale ? `<section class="card stale" role="alert"><h2>${t('stale.title')}</h2>
    ${stale.newerCommit ? `<p>${t('stale.newer', { commit: esc(pr.meta.headCommittedAt), review: esc(options.reviewCommittedAt) })}</p>` : ''}
    ${unmentioned.length ? `<p>${t('stale.files')}</p><ul>${unmentioned.map((file) => `<li><code>${esc(file)}</code></li>`).join('')}</ul>` : ''}</section>` : '';
  const sourceKind = ['agent', 'human'].includes(data.author) ? data.author : 'unspecified';
  const sourceHtml = `<p class="source" data-source="${sourceKind}"><b>${t(`source.${sourceKind}`)}.</b> ${t('source.reminder')}</p>`;
  const builtAt = (options.builtAt ?? new Date()).toISOString();
  return page(`PR ${data.pr} · ${pr.meta.title}`, `
<div class="wrap">
  <div class="top"><a href="index.html" class="sub">${t('page.back')}</a>
    <h1>${esc(pr.meta.title)}</h1>
    <div class="meta"><span><b>${esc(data.repo)}</b> #${esc(data.pr)}</span><span>${esc(pr.meta.headRefName)} → ${esc(pr.meta.baseRefName)}</span>
      <span>${t('page.files', { n: pr.files.length })} · <b class="a">+${pr.meta.additions}</b> <b class="d">-${pr.meta.deletions}</b></span>
      <span>${t('page.commits', { n: pr.meta.commits.length })}</span><span>${esc(pr.meta.state)}</span>
      <span class="build">${t('page.commit', { sha: `<code>${esc(String(pr.meta.headRefOid).slice(0, 7))}</code>` })} · ${t('page.builtAt', { time: `<time datetime="${esc(builtAt)}">${esc(builtAt)}</time>` })}</span>
      </div>${pr.meta.url ? `<a class="btnlink" href="${esc(pr.meta.url)}" target="_blank" rel="noopener">${t('page.openPr', { pr: esc(data.pr) })}</a>` : ''}</div>
  <nav class="tabs"><button data-tab="review" class="on">${t('page.tabReview')}</button><button data-tab="graph">${t('page.tabGraph')}</button></nav>
  <div id="tab-review">
  ${staleHtml}${sourceHtml}
  ${data.summary ? `<p class="lead">${esc(data.summary)}</p>` : ''}
  ${renderGuide(data.guide)}
  ${(data.risks || []).length ? `<section class="card"><h2>${t('page.risks')}</h2><ul>${data.risks.map((risk) => `<li>${esc(risk)}</li>`).join('')}</ul></section>` : ''}
  ${(data.verify || []).length ? `<section class="card"><h2>${t('page.verified')}</h2><ul>${data.verify.map((item) => `<li><code>${esc(item)}</code></li>`).join('')}</ul></section>` : ''}
  <div class="bar"><span class="progress" id="prog">${t('bar.progress', { n: 0, total })}</span><div class="tools">
    <div class="seg"><button id="mode" aria-pressed="false" title="${t('bar.splitTitle')}">${t('bar.split')}</button><button id="wrap" aria-pressed="false" title="${t('bar.wrapTitle')}">${t('bar.wrap')}</button></div>
    <div class="seg"><button id="expand" title="${t('bar.expandTitle')}">${t('bar.expand')}</button><button id="fold">${t('bar.fold')}</button></div>
    ${pr.meta.url ? `<a class="btnlink" href="${esc(pr.meta.url)}" target="_blank" rel="noopener">${t('bar.prLink', { pr: esc(data.pr) })}</a>` : ''}<button class="primary" id="copy">${t('bar.copy')}</button></div></div>
  ${readFirstHtml}${decisionsHtml}${restHtml}${skipHtml}
  </div>
  <div id="tab-graph" hidden>${graph.html}</div>
</div>
${chatEnabled() ? `<aside id="drawer" hidden aria-label="${t('drawer.aria')}">
  <header><div class="dh"><span class="dt">${t('drawer.title')}</span><code id="dfile"></code></div><div class="dact"><button id="dclear">${t('drawer.clear')}</button><button id="dclose">${t('drawer.close')}</button></div></header>
  <div id="dconsent" hidden></div>
  <div id="dintro"><p>${t('drawer.intro')}</p><div class="chips"></div></div>
  <div id="dlog" aria-live="polite"></div>
  <footer><textarea id="dinput" rows="2" placeholder="${t('drawer.placeholder')}"></textarea><div class="dsend"><span class="hint">${t('drawer.hint')}</span><button class="primary" id="dsend">${t('drawer.send')}</button></div></footer>
</aside>` : ''}
<script>window.__I18N__=${JSON.stringify(CLIENT_STRINGS).replace(/</g, '\\u003c')};window.T=(key,vars)=>{let text=window.__I18N__[key]??key;if(typeof text!=='string')return text;for(const name in vars)text=text.split('{'+name+'}').join(vars[name]);return text};</script>
<script>window.__REVIEW__=${JSON.stringify({ key, total, titles: (data.decisions || []).map((d) => d.title), pr: data.pr, repo: data.repo, sha: pr.meta.headRefOid }).replace(/</g, '\\u003c')};</script>
<script>${CLIENT_JS}</script>
<script>${OPEN_HASH_JS}</script>
<script>${CHAT_JS}</script>
<script>window.__GRAPH__=${JSON.stringify(graph.json).replace(/</g, '\\u003c')};</script>
<script>${GRAPH_JS}</script>`, { liveReload: !staticRender });
}

export function renderIndex(entries, options = {}) {
  const rows = entries.map((entry) => `<a class="card row" href="${esc(entry.href)}"><div><h2>${esc(entry.title)}</h2>
    <span class="sub">${esc(entry.repo)} #${esc(entry.pr)} · ${entry.files} file · <b class="a">+${entry.add}</b> <b class="d">-${entry.del}</b> · ${esc(entry.state)}</span></div>
    <span class="tag" data-prog="${esc(entry.key)}" data-total="${esc(entry.total)}"></span></a>`).join('');
  return page(t('index.title'), `<div class="wrap"><h1>${t('index.title')}</h1>
    <p class="sub">${t('index.sub', { dataDir: esc(path.relative(config.projectRoot, DATA) || '.') })}</p>${rows || `<p class="sub">${t('index.empty')}</p>`}</div>
    <script>${INDEX_JS}</script>`, { liveReload: !options.static });
}

function page(title, body, { liveReload = true } = {}) {
  return `<!doctype html><html lang="${t('meta.htmlLang')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${CSS}</style></head><body>${body}${liveReload ? "<script>if(location.protocol.startsWith('http')){new EventSource('/__reload').onmessage=()=>location.reload()}</script>" : ''}</body></html>`;
}

// ---- build ----
// build the page of one data file (used by check); errors are thrown to the caller
export function buildOne(name) {
  fs.mkdirSync(SITE, { recursive: true }); fs.mkdirSync(CACHE, { recursive: true });
  const data = JSON.parse(fs.readFileSync(dataPathOf(name), 'utf8'));
  checkReviewFile(data, name);
  const outFile = path.join(SITE, name.replace(/\.json$/, '.html'));
  fs.writeFileSync(outFile, renderReview(data, fetchPr(data.repo, data.pr), { reviewCommittedAt: reviewFileTime(name) }));
  return outFile;
}

export function buildAll({ static: staticMode = false } = {}) {
  fs.mkdirSync(SITE, { recursive: true }); fs.mkdirSync(CACHE, { recursive: true }); fs.mkdirSync(DATA, { recursive: true });
  const entries = [];
  for (const name of listDataFiles()) {
    const out = `${name.replace(/\.json$/, '')}.html`;
    try {
      const data = JSON.parse(fs.readFileSync(dataPathOf(name), 'utf8'));
      checkReviewFile(data, name);
      const pr = fetchPr(data.repo, data.pr);
      fs.writeFileSync(path.join(SITE, out), renderReview(data, pr, { static: staticMode, reviewCommittedAt: reviewFileTime(name) }));
      entries.push({ href: out, title: pr.meta.title, repo: data.repo, pr: data.pr, files: pr.files.length, add: pr.meta.additions, del: pr.meta.deletions, state: pr.meta.state, key: `${data.repo}#${data.pr}`, total: (data.decisions || []).length });
    } catch (error) { console.error(`! ${name}: ${error.message.split('\n')[0]}`); }
  }
  fs.writeFileSync(path.join(SITE, 'index.html'), renderIndex(entries, { static: staticMode }));
  runBuiltListeners(entries, { siteDir: SITE });
  return entries.length;
}

// one self-contained static page for one PR; null when no data file matches
export function exportPage(repo, number) {
  const data = lookupData(repo, number);
  if (!data) return null;
  checkReviewFile(data, `${repo.split('/').at(-1)}-${number}.json`);
  const name = listDataFiles().find((file) => { try { const candidate = JSON.parse(fs.readFileSync(dataPathOf(file), 'utf8')); return candidate.repo === repo && String(candidate.pr) === String(number); } catch { return false; } });
  return renderReview(data, fetchPr(data.repo, data.pr), { static: true, reviewCommittedAt: name ? reviewFileTime(name) : null });
}

// ---- scaffold: compact fact sheet for the LLM (cheap to read instead of the whole diff) ----
export function scaffold(repo, number, options = {}) {
  checkPrNumber(number, 'scaffold');
  const name = `${repo.split('/').at(-1)}-${number}.json`;
  const file = path.join(DATA, name);
  fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(CACHE, { recursive: true });
  const stub = { schemaVersion: SCHEMA_VERSION, repo, pr: Number(number), summary: '', risks: [], verify: [], decisions: [{ title: '', why: '', ask: '', files: [] }], notes: {}, skip: [] };
  if (options.base) Object.assign(stub, { source: 'git', base: options.base, head: options.head || 'HEAD', ...(options.repoPath ? { repoPath: options.repoPath } : {}) });
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(stub, null, 2) + '\n');
  const pr = fetchPr(repo, number);
  const lines = pr.files.map((f) => `${String(f.add).padStart(4)} +  ${String(f.del).padStart(4)} -  ${f.path}`);
  return `${pr.meta.title}\n${pr.meta.headRefName} -> ${pr.meta.baseRefName}  (+${pr.meta.additions}/-${pr.meta.deletions}, ${pr.files.length} files)\n${lines.join('\n')}\n\nstub: ${file}`;
}

const GRAPH_JS = fs.readFileSync(path.join(ROOT, 'graph.client.js'), 'utf8');
const CHAT_JS = fs.readFileSync(path.join(ROOT, 'chat.client.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');

// Opens the file block a "Read first" link points to (also a skipped file inside its folded list), on click, on a hash change and on load.
export const OPEN_HASH_JS = `(()=>{const openHash=()=>{const e=location.hash&&document.getElementById(decodeURIComponent(location.hash.slice(1)));if(!e)return;for(let n=e;n;n=n.parentElement)if(n.tagName==='DETAILS')n.open=true;e.scrollIntoView()};addEventListener('hashchange',openHash);document.querySelectorAll('a.goto').forEach(a=>a.addEventListener('click',()=>setTimeout(openHash,0)));openHash()})();`;

const CLIENT_JS = `(()=>{const R=window.__REVIEW__,S=window.localStorage;const g=(k)=>{try{return JSON.parse(S.getItem('rh:'+k))}catch{return null}},s=(k,v)=>{try{S.setItem('rh:'+k,JSON.stringify(v))}catch{}};
document.querySelectorAll('input[type=checkbox][data-k]').forEach(c=>{c.checked=!!g(c.dataset.k);c.onchange=()=>s(c.dataset.k,c.checked)});
const vs=[...document.querySelectorAll('.verdict')];
function paint(){let n=0;vs.forEach(v=>{const st=g(v.dataset.k)||{};v.querySelectorAll('button').forEach(b=>{b.className=st.v===b.dataset.v?'on-'+b.dataset.v:''});if(st.v)n++});document.getElementById('prog').textContent=T('c.progress',{n:n,total:R.total});s(R.key+':done',n)}
vs.forEach(v=>{const st=g(v.dataset.k)||{};v.querySelector('input').value=st.n||'';v.querySelectorAll('button').forEach(b=>b.onclick=()=>{const c=g(v.dataset.k)||{};c.v=b.dataset.v;s(v.dataset.k,c);paint()});v.querySelector('input').oninput=e=>{const c=g(v.dataset.k)||{};c.n=e.target.value;s(v.dataset.k,c)}});paint();
const B=document.body;const bar=document.querySelector('.bar');const setH=()=>document.documentElement.style.setProperty('--barh',(bar.offsetHeight-1)+'px');setH();addEventListener('resize',setH);const pref=(k,cls,btn,on,off)=>{let v=g('pref:'+k);if(v==null)v=false;const ap=()=>{B.classList.toggle(cls,!!v);btn.classList.toggle('on',!!v);btn.setAttribute('aria-pressed',String(!!v))};ap();btn.onclick=()=>{v=!v;s('pref:'+k,v);ap()}};pref('split','split',document.getElementById('mode'),T('c.split.on'),T('c.split.off'));pref('wrap','wrap',document.getElementById('wrap'),T('c.wrap.on'),T('c.wrap.off'));document.getElementById('fold').onclick=()=>document.querySelectorAll('details.file').forEach(d=>d.open=false);document.getElementById('expand').onclick=()=>document.querySelectorAll('details.file').forEach(d=>d.open=!d.dataset.spec);
const idb=()=>new Promise((res,rej)=>{const q=indexedDB.open('review-hub',1);q.onupgradeneeded=()=>q.result.createObjectStore('f');q.onsuccess=()=>res(q.result);q.onerror=()=>rej(q.error)});const idbGet=async k=>{try{const db=await idb();return await new Promise(r=>{const q=db.transaction('f').objectStore('f').get(k);q.onsuccess=()=>r(q.result??null);q.onerror=()=>r(null)})}catch{return null}};const idbSet=async(k,v)=>{try{const db=await idb();db.transaction('f','readwrite').objectStore('f').put(v,k)}catch{}};
document.querySelectorAll('.specbtn').forEach(b=>b.onclick=()=>{const d=b.closest('details');d.classList.toggle('showdiff');b.textContent=d.classList.contains('showdiff')?T('c.onlyTests'):T('c.fullDiff')});
document.querySelectorAll('.fullview[data-loaded]').forEach(box=>box.querySelectorAll('tr.foldrow').forEach(tr=>tr.onclick=()=>{box.querySelectorAll('tr.h[data-g="'+tr.dataset.g+'"]').forEach(x=>x.classList.remove('h'));tr.remove()}));
document.querySelectorAll('.fvbtn').forEach(btn=>btn.onclick=async()=>{const d=btn.closest('details'),box=d.querySelector('.fullview');if(d.classList.contains('showfull')){d.classList.remove('showfull');btn.textContent=T('c.fullFile');return}
if(!box.dataset.loaded){btn.textContent=T('c.loading');try{const ck=R.repo+'@'+R.sha+':'+btn.dataset.path;let html=await idbGet(ck);if(html==null){const r=await fetch('/__file?repo='+encodeURIComponent(R.repo)+'&pr='+R.pr+'&path='+encodeURIComponent(btn.dataset.path));if(!r.ok)throw new Error(await r.text());html=await r.text();idbSet(ck,html)}box.innerHTML=html;box.dataset.loaded=1;box.querySelectorAll('tr.foldrow').forEach(tr=>tr.onclick=()=>{box.querySelectorAll('tr.h[data-g="'+tr.dataset.g+'"]').forEach(x=>x.classList.remove('h'));tr.remove()})}catch(e){btn.textContent=T('c.fullFile');alert(T('c.loadFail',{error:e.message}));return}}
d.classList.add('showfull');btn.textContent=T('c.fullDiffFile')});
document.getElementById('copy').onclick=async()=>{const out=[T('c.report.title',{repo:R.repo,pr:R.pr})];vs.forEach((v,i)=>{const st=g(v.dataset.k)||{};out.push((i+1)+'. '+R.titles[i]+': '+(st.v==='ok'?T('c.report.ok'):st.v==='ask'?T('c.report.fix'):T('c.report.unseen'))+(st.n?' — '+st.n:''))});const t=out.join('\\n');try{await navigator.clipboard.writeText(t);document.getElementById('copy').textContent=T('c.copied')}catch{prompt(T('c.copyPrompt'),t)}}})()`;

const INDEX_JS = `document.querySelectorAll('[data-prog]').forEach(e=>{try{const n=JSON.parse(localStorage.getItem('rh:'+e.dataset.prog+':done'))||0;e.textContent=n+'/'+e.dataset.total}catch{}})`;
