// "File relations" tab: directory tree of changed non-spec files + import arcs (derived from code, zero tokens).
import path from 'node:path';

const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.vue'];
const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

export function parseImports(content) {
  const found = new Set();
  const pattern = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"](\.{1,2}\/[^'"]*)['"]/g;
  let match;
  while ((match = pattern.exec(content))) found.add(match[1]);
  return [...found];
}

export function resolveImport(fromPath, specifier, known) {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromPath), specifier));
  const candidates = [base, ...EXTENSIONS.map((ext) => base + ext), ...EXTENSIONS.map((ext) => `${base}/index${ext}`)];
  return candidates.find((candidate) => known.has(candidate)) || null;
}

// ---- imports per language: each returns the changed files (from `known`) that `filePath` imports ----
const endsWithPath = (known, suffix) => [...known].filter((candidate) => candidate === suffix || candidate.endsWith('/' + suffix));

function jsTargets(filePath, content, known) {
  return parseImports(content).map((specifier) => resolveImport(filePath, specifier, known)).filter(Boolean);
}

function pythonTargets(filePath, content, known) {
  const dir = path.posix.dirname(filePath), out = new Set();
  const addModule = (modulePath) => { for (const suffix of [`${modulePath}.py`, `${modulePath}/__init__.py`]) endsWithPath(known, suffix).forEach((hit) => out.add(hit)); };
  const addRelative = (dots, name) => {
    let base = dir; for (let i = 1; i < dots.length; i++) base = path.posix.dirname(base);
    const modulePath = path.posix.join(base, name.split('.').filter(Boolean).join('/'));
    for (const candidate of [`${modulePath}.py`, `${modulePath}/__init__.py`]) if (known.has(candidate)) out.add(candidate);
  };
  for (const line of content.split('\n')) {
    const from = line.match(/^\s*from\s+(\.*)([\w.]*)\s+import\s+(.+)$/);
    if (from) {
      const [, dots, name, names] = from;
      const imported = names.replace(/[()\\]/g, '').split(',').map((part) => part.trim().split(/\s+as\s+/)[0]).filter((part) => /^\w+$/.test(part));
      if (dots) { if (name) addRelative(dots, name); imported.forEach((item) => addRelative(dots, name ? `${name}.${item}` : item)); }
      else { addModule(name.replace(/\./g, '/')); imported.forEach((item) => addModule(`${name.replace(/\./g, '/')}/${item}`)); }
      continue;
    }
    const plain = line.match(/^\s*import\s+([\w., ]+)/);
    if (plain) plain[1].split(',').map((part) => part.trim().split(/\s+as\s+/)[0]).filter(Boolean).forEach((name) => addModule(name.replace(/\./g, '/')));
  }
  return [...out];
}

function dartTargets(filePath, content, known) {
  const out = new Set(); const pattern = /^\s*(?:import|export|part)\s+['"]([^'"]+\.dart)['"]/gm; let match;
  while ((match = pattern.exec(content))) {
    const spec = match[1];
    if (spec.startsWith('package:')) { const rest = spec.replace(/^package:[^/]+\//, ''); endsWithPath(known, `lib/${rest}`).forEach((hit) => out.add(hit)); }
    else if (!spec.startsWith('dart:')) { const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(filePath), spec)); if (known.has(resolved)) out.add(resolved); }
  }
  return [...out];
}

function goTargets(filePath, content, known) {
  const out = new Set(); const specs = new Set();
  for (const block of content.matchAll(/^\s*import\s*\(([\s\S]*?)\)/gm)) for (const m of block[1].matchAll(/"([^"]+)"/g)) specs.add(m[1]);
  for (const m of content.matchAll(/^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/gm)) specs.add(m[1]);
  const goFiles = [...known].filter((candidate) => candidate.endsWith('.go') && !candidate.endsWith('_test.go'));
  for (const spec of specs) {
    const parts = spec.split('/');
    for (let k = parts.length; k >= 1; k--) {
      const suffix = parts.slice(-k).join('/');
      if (k === 1 && parts.length > 1) break; // a bare last segment is too loose when the path has several
      const hits = goFiles.filter((candidate) => { const dir = path.posix.dirname(candidate); return dir === suffix || dir.endsWith('/' + suffix); });
      if (hits.length) { hits.slice(0, 3).forEach((hit) => out.add(hit)); break; }
    }
  }
  return [...out];
}

export function importTargets(filePath, content, known) {
  const ext = path.posix.extname(filePath);
  if (ext === '.py') return pythonTargets(filePath, content, known);
  if (ext === '.dart') return dartTargets(filePath, content, known);
  if (ext === '.go') return goTargets(filePath, content, known);
  if (EXTENSIONS.includes(ext)) return jsTargets(filePath, content, known);
  return [];
}

function flattenTree(paths) {
  const split = paths.map((filePath) => filePath.split('/'));
  let common = 0;
  while (split.length && split.every((parts) => parts.length > common + 1 && parts[common] === split[0][common])) common++;
  const root = { children: new Map() };
  split.forEach((parts, index) => {
    let node = root;
    parts.slice(common).forEach((part, depth, rest) => {
      if (!node.children.has(part)) node.children.set(part, { name: part, children: new Map(), file: null });
      node = node.children.get(part);
      if (depth === rest.length - 1) node.file = paths[index];
    });
  });
  const rows = [];
  const walk = (node, depth) => {
    const entries = [...node.children.values()].sort((a, b) => (!!a.file - !!b.file) || a.name.localeCompare(b.name));
    for (const child of entries) {
      if (child.file) { rows.push({ type: 'file', label: child.name, depth, path: child.file }); continue; }
      let merged = child, name = child.name;
      while (merged.children.size === 1 && ![...merged.children.values()][0].file) { merged = [...merged.children.values()][0]; name += '/' + merged.name; }
      rows.push({ type: 'dir', label: name, depth });
      walk(merged, depth + 1);
    }
  };
  walk(root, 0);
  return { rows, prefix: (split[0] || []).slice(0, common).join('/') };
}

export function buildGraph({ t, files, decisionOf, titles, whatOf, relations = [], getContent }) {
  const known = new Set(files.map((file) => file.path));
  const edges = [];
  const seen = new Set();
  for (const file of files) {
    const content = getContent(file.path);
    if (!content) continue;
    for (const target of importTargets(file.path, content, known)) {
      if (target !== file.path && !seen.has(file.path + '>' + target)) { seen.add(file.path + '>' + target); edges.push({ from: file.path, to: target, kind: 'import' }); }
    }
  }
  const byRef = (ref) => [...known].find((candidate) => candidate === ref || candidate.endsWith('/' + ref));
  for (const [from, to, label] of relations) {
    const source = byRef(from), target = byRef(to);
    if (source && target) edges.push({ from: source, to: target, kind: 'manual', label });
  }

  const { rows, prefix } = flattenTree([...known].sort());
  const ROW = 28, INDENT = 18, X0 = 12, TOP = 8, CHAR = 8;
  const rowIndex = new Map(rows.map((row, index) => [row.path, index]));
  const byPath = new Map(files.map((file) => [file.path, file]));
  const yOf = (index) => TOP + index * ROW + ROW / 2;
  const labelEnd = (row) => X0 + row.depth * INDENT + 16 + row.label.length * CHAR;
  const statText = (file) => `+${file.add} −${file.del}${file.isNew ? ' · mới' : ''}`;
  const maxX = Math.max(...rows.map((row) => row.type === 'file' ? labelEnd(row) + 10 + statText(byPath.get(row.path)).length * 6.4 : labelEnd(row)));
  const arcX = Math.ceil(maxX + 36);
  const width = arcX + 250, height = TOP * 2 + rows.length * ROW;

  const rowsSvg = rows.map((row, index) => {
    const y = yOf(index), x = X0 + row.depth * INDENT;
    if (row.type === 'dir') return `<g class="gdir"><text x="${x}" y="${y + 4}">▾ ${esc(row.label)}/</text></g>`;
    const file = byPath.get(row.path); const dec = decisionOf.get(row.path);
    return `<g class="gn" data-path="${esc(row.path)}"><rect class="hit" x="0" y="${y - ROW / 2}" width="${arcX + 12}" height="${ROW}"/>
      <circle class="dot d${dec ?? 'x'}" cx="${x + 5}" cy="${y}" r="5"/><text class="gname" x="${x + 16}" y="${y + 4}">${esc(row.label)}</text>
      <text class="gstat" x="${labelEnd(row) + 10}" y="${y + 4}">${esc(statText(file))}</text></g>`;
  }).join('');
  const edgesSvg = edges.map((edge) => {
    const y1 = yOf(rowIndex.get(edge.from)), y2 = yOf(rowIndex.get(edge.to));
    const bend = Math.min(28 + Math.abs(y2 - y1) * 0.42, 230);
    return `<path class="ge ${edge.kind}" data-from="${esc(edge.from)}" data-to="${esc(edge.to)}" d="M${arcX} ${y1} C${arcX + bend} ${y1} ${arcX + bend} ${y2} ${arcX + 3} ${y2}" marker-end="url(#garrow)"><title>${esc(edge.from)} → ${esc(edge.to)}${edge.label ? ': ' + esc(edge.label) : ''}</title></path>`;
  }).join('');
  const dots = rows.filter((row) => row.type === 'file').map((row) => `<circle class="gend" cx="${arcX}" cy="${yOf(rowIndex.get(row.path))}" r="3"/>`).join('');

  const legend = [...titles.map((title, index) => `<span><i class="dot d${index}"></i>${esc(title)}</span>`), `<span><i class="dot dx"></i>${t('graph.ungrouped')}</span>`].join('');
  const html = `<section class="card"><header><span class="tag">${t('graph.tag')}</span><h2>${t('graph.title')}</h2></header>
    <p class="sub">${t('graph.sub', { prefix: prefix ? t('graph.prefix', { prefix: esc(prefix) }) : '', relations: relations.length ? t('graph.relations') : '' })}</p>
    <div class="legend gl">${legend}</div>
    ${edges.length ? '' : `<p class="note">${t('graph.noEdges')}</p>`}
    <div class="dwrap"><svg id="gsvg" viewBox="0 0 ${width} ${height}" style="width:${width}px;max-width:none" role="img" aria-label="${t('graph.aria')}">
      <defs><marker id="garrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" class="garrowhead"/></marker></defs>
      ${rowsSvg}${edgesSvg}${dots}</svg></div>
    <div id="gdetail" class="gdetail"><p class="sub">${t('graph.none')}</p></div></section>`;

  const nodes = {};
  for (const file of files) nodes[file.path] = {
    what: whatOf.get(file.path) || '', decision: decisionOf.get(file.path) ?? null, add: file.add, del: file.del, isNew: !!file.isNew,
    deps: edges.filter((edge) => edge.from === file.path).map((edge) => ({ path: edge.to, label: edge.label || '' })),
    usedBy: edges.filter((edge) => edge.to === file.path).map((edge) => ({ path: edge.from, label: edge.label || '' })),
  };
  return { html, json: { nodes, titles } };
}
