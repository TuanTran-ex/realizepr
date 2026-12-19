import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { init, fetchPr, renderReview } from '../src.mjs';
import { repoRoot, runHub, makeTempDir, makeTempGitRepo, allowRepoPath } from './helpers.mjs';

const english = JSON.parse(fs.readFileSync(path.join(repoRoot, 'locales', 'en.json'), 'utf8'));
const escapeHtml = (text) => text.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);

function buildProject(configOverrides = {}) {
  const repoDir = makeTempGitRepo();
  fs.rmSync(path.join(repoDir, 'README.md'));
  execFileSync('git', ['-C', repoDir, 'commit', '-q', '-am', 'remove readme']);
  const projectDir = makeTempDir('realizepr-static-');
  runHub(['init'], { cwd: projectDir });
  const configFile = path.join(projectDir, 'realizepr.config.json');
  fs.writeFileSync(configFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(configFile, 'utf8')), ...configOverrides }));
  allowRepoPath(projectDir, repoDir);
  runHub(['scaffold', 'demo', '1', '--base', 'HEAD~2', '--path', repoDir], { cwd: projectDir });
  const data = JSON.parse(fs.readFileSync(path.join(projectDir, '.realizepr', 'data', 'demo-1.json'), 'utf8'));
  return { projectDir, data };
}

function render(configOverrides, options) {
  const { projectDir, data } = buildProject(configOverrides);
  init(projectDir);
  return renderReview(data, fetchPr('demo', 1), options);
}

const embeddedBoxes = (html) => html.match(/<div class="fullview" data-loaded="1">[\s\S]*?<\/details>/g) || [];

test('static render embeds changed files and hides chat', () => {
  const html = render({}, { static: true });
  const boxes = embeddedBoxes(html);
  assert.equal(boxes.length, 2);
  assert.ok(boxes.some((box) => box.includes('value')));
  assert.ok(!html.includes('class="askbtn"'));
  assert.ok(!html.includes('id="drawer"'));
});

test('normal render is unchanged', () => {
  const html = render({}, {});
  assert.ok(html.includes('<div class="fullview"></div>'));
  assert.ok(html.includes('class="askbtn"'));
});

test('a file over the per-file cap shows a note and no content', () => {
  const html = render({ static: { embedMaxKbPerFile: 0 } }, { static: true });
  const addedBox = embeddedBoxes(html).find((box) => box.includes(escapeHtml(english['full.tooLarge'].split('{kb}')[1].trim())));
  assert.ok(addedBox, 'expected a too-large note');
  assert.ok(!embeddedBoxes(html).some((box) => box.includes('<table class="full">')));
});

test('the total cap stops embedding files', () => {
  const html = render({ static: { embedMaxKbTotal: 0 } }, { static: true });
  assert.ok(!embeddedBoxes(html).some((box) => box.includes('<table class="full">')));
  assert.ok(html.includes(escapeHtml(english['full.tooLarge'].split('{kb}')[1].trim())));
});

test('the page budget stops embedding full-file markup', () => {
  const html = render({ static: { embedMaxKbPage: 0 } }, { static: true });
  assert.ok(!embeddedBoxes(html).some((box) => box.includes('<table class="full">')));
  assert.ok(html.includes(escapeHtml(english['full.tooLarge'].split('{kb}')[1].trim())));
});

test('a file deleted in the PR renders the deleted note', () => {
  const html = render({}, { static: true });
  assert.ok(embeddedBoxes(html).some((box) => box.includes(english['full.deleted'])));
});

test('the client attaches fold handlers to embedded views', () => {
  assert.ok(render({}, { static: true }).includes('.fullview[data-loaded]'));
});
