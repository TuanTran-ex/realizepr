import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot, runHub, makeTempDir } from './helpers.mjs';

const PLUGIN_SOURCE = `
export function register({ registerSource, onBuilt, parseDiff }) {
  registerSource('fake', {
    fetch() {
      const diff = [
        'diff --git a/src/webhooks/retry-policy.ts b/src/webhooks/retry-policy.ts', 'new file mode 100644', '--- /dev/null', '+++ b/src/webhooks/retry-policy.ts', '@@ -0,0 +1 @@', '+export const MAX_ATTEMPTS = 3;',
        'diff --git a/src/webhooks/webhook-sender.ts b/src/webhooks/webhook-sender.ts', 'new file mode 100644', '--- /dev/null', '+++ b/src/webhooks/webhook-sender.ts', '@@ -0,0 +1 @@', '+export const sender = 1;', '',
      ].join('\\n');
      const files = parseDiff(diff);
      return { meta: { number: 12, title: 'Retry webhooks', url: null, headRefOid: 'abc', baseRefName: 'main', headRefName: 'retry', additions: 2, deletions: 0, state: 'LOCAL', commits: [] }, files };
    },
  });
  onBuilt((entries, context) => { require_fs().writeFileSync(context.siteDir + '/built.marker', String(entries.length)); });
}
import fs from 'node:fs';
const require_fs = () => fs;
`;

function makeProject(pluginEntries) {
  const projectDir = makeTempDir('realizepr-plugin-');
  fs.writeFileSync(path.join(projectDir, 'realizepr.config.json'), JSON.stringify({ language: 'en', dataDir: 'data', outDir: 'site', cacheDir: 'cache', plugins: pluginEntries }));
  fs.writeFileSync(path.join(projectDir, 'plugin.mjs'), PLUGIN_SOURCE);
  fs.mkdirSync(path.join(projectDir, 'data'));
  return projectDir;
}

const exampleWith = (source) => ({ ...JSON.parse(fs.readFileSync(path.join(repoRoot, 'examples', 'example-pr.json'), 'utf8')), source });

test('a plugin source builds a review and the onBuilt hook runs', () => {
  const projectDir = makeProject(['./plugin.mjs']);
  fs.writeFileSync(path.join(projectDir, 'data', 'widgets-12.json'), JSON.stringify(exampleWith('fake')));
  const result = runHub(['build'], { cwd: projectDir });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(projectDir, 'site', 'widgets-12.html')));
  assert.equal(fs.readFileSync(path.join(projectDir, 'site', 'built.marker'), 'utf8'), '1');
});

test('an unknown source names the known ones', () => {
  const projectDir = makeProject(['./plugin.mjs']);
  fs.writeFileSync(path.join(projectDir, 'data', 'widgets-12.json'), JSON.stringify(exampleWith('nope')));
  const result = runHub(['build'], { cwd: projectDir });
  assert.match(result.stderr, /unknown source "nope" \(known: fake, git, github\)/);
});

test('a missing plugin stops the CLI with exit 1 and names the entry', () => {
  const projectDir = makeProject(['./missing.mjs']);
  const result = runHub(['build'], { cwd: projectDir });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /plugin "\.\/missing\.mjs"/);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
});

test('a data file without schemaVersion still builds', () => {
  const projectDir = makeProject(['./plugin.mjs']);
  const { schemaVersion, ...legacyData } = exampleWith('fake');
  fs.writeFileSync(path.join(projectDir, 'data', 'widgets-12.json'), JSON.stringify(legacyData));
  const result = runHub(['build'], { cwd: projectDir });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(fs.existsSync(path.join(projectDir, 'site', 'widgets-12.html')));
});
