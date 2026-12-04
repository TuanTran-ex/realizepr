import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from './helpers.mjs';

const read = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8');
const REQUIRED_FILES = ['CONTRIBUTING.md', 'TRADEMARK.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md', '.github/ISSUE_TEMPLATE/bug_report.md', '.github/ISSUE_TEMPLATE/feature_request.md', '.github/pull_request_template.md'];

test('community and legal files exist', () => {
  const missing = REQUIRED_FILES.filter((file) => !fs.existsSync(path.join(repoRoot, file)));
  assert.deepEqual(missing, []);
});

test('README states the license and links the policy files', () => {
  const readme = read('README.md');
  assert.ok(readme.includes('Apache-2.0'));
  for (const link of ['TRADEMARK.md', 'CONTRIBUTING.md', 'SECURITY.md']) assert.ok(readme.includes(link), `README does not link ${link}`);
});

test('CONTRIBUTING explains the DCO sign-off and how to run tests', () => {
  const contributing = read('CONTRIBUTING.md');
  assert.ok(contributing.includes('Signed-off-by'));
  assert.ok(contributing.includes('npm test'));
});

test('docs/CI.md explains the three publishers and README mentions init --ci', () => {
  const guide = read('docs/CI.md');
  for (const part of ['artifact', 'cloudflare', 'pages', 'Cloudflare Access', 'CLOUDFLARE_API_TOKEN']) assert.ok(guide.includes(part), part);
  assert.ok(read('README.md').includes('init --ci'));
});

test('the docs explain agent automation and the optional reminder', () => {
  assert.ok(read('README.md').includes('init --ci --agent'));
  for (const part of ['optional', 'ci.remindMissing', 'ci-missing']) assert.ok(read('docs/CI.md').includes(part), part);
  for (const part of ['agent.prCommands', 'agent-hook', 'command -v realizepr >/dev/null 2>&1 && realizepr agent-hook || true']) assert.ok(read('docs/ADOPTING.md').includes(part), part);
});

test('the docs explain setup for each agent tool and what is untested', () => {
  const adopting = read('docs/ADOPTING.md');
  for (const part of ['--agents', '.agents/skills/', '.codex/hooks.json', '.github/hooks/realizepr.json', '/hooks', 'Antigravity', 'not tested']) assert.ok(adopting.includes(part), part);
  for (const part of ['Codex', 'Copilot', 'Antigravity']) assert.ok(read('README.md').includes(part), part);
});
