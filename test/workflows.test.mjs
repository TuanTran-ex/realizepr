import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from './helpers.mjs';

const PAGES = 'ci/templates/pages.yml';
const PUBLISH = '.github/workflows/publish.yml';
const files = [...fs.readdirSync(path.join(repoRoot, '.github/workflows')).filter((name) => /\.ya?ml$/.test(name)).map((name) => `.github/workflows/${name}`),
  ...fs.readdirSync(path.join(repoRoot, 'ci/templates')).filter((name) => /\.ya?ml$/.test(name)).map((name) => `ci/templates/${name}`)];
const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');

// every "key: value" line nested under a `permissions:` line
function permissionsOf(text) {
  const grants = [];
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    const header = line.match(/^(\s*)permissions:\s*$/);
    if (!header) return;
    for (let next = index + 1; next < lines.length; next++) {
      const entry = lines[next].match(/^(\s+)([\w-]+):\s*(\w+)\s*(#.*)?$/);
      if (!entry || entry[1].length <= header[1].length) break;
      grants.push(`${entry[2]}: ${entry[3]}`);
    }
  });
  return grants;
}

test('the workflows and templates are found', () => {
  assert.ok(files.includes('.github/workflows/ci.yml') && files.includes(PUBLISH) && files.includes(PAGES));
});

test('every uses: references a full commit SHA', () => {
  for (const file of files) {
    const uses = read(file).split('\n').filter((line) => /^\s*-?\s*uses:/.test(line));
    for (const line of uses) assert.match(line, /uses:\s*[\w./-]+@[0-9a-f]{40}(\s|$)/, `${file}: ${line.trim()}`);
  }
});

test('only the pages publisher may grant contents: write', () => {
  for (const file of files) {
    const grants = permissionsOf(read(file));
    assert.ok(grants.length > 0, `${file} declares permissions`);
    if (file === PAGES) continue;
    assert.ok(!grants.includes('contents: write'), file);
    for (const grant of grants) {
      const allowed = ['contents: read', 'pull-requests: read', 'pull-requests: write'];
      if (file === PUBLISH) allowed.push('id-token: write');
      assert.ok(allowed.includes(grant), `${file}: ${grant}`);
    }
  }
});

test('the pages publisher grants contents: write and pull-requests: write only', () => {
  assert.deepEqual(permissionsOf(read(PAGES)).sort(), ['contents: write', 'pull-requests: write']);
});

test('CI runs npm test on Linux and macOS', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /ubuntu-latest/);
  assert.match(ci, /macos-latest/);
  assert.match(ci, /run: npm test/);
});

test('publish runs from a SemVer tag, after tests on both systems, with provenance', () => {
  const publish = read(PUBLISH);
  assert.match(publish, /tags:\s*\n\s*- 'v\[0-9\]/);
  assert.match(publish, /needs: test/);
  assert.match(publish, /ubuntu-latest, macos-latest/);
  assert.match(publish, /id-token: write/);
  assert.match(publish, /npm publish --provenance/);
});
