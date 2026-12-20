// Every Must functional requirement has a test (NFR-008): docs/TESTING.md is the map and this test keeps it true.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from './helpers.mjs';

// the Must functional requirements of the SRS (27); a new Must requirement is added here and in docs/TESTING.md
export const MUST = ['FR-001', 'FR-002', 'FR-003', 'FR-004', 'FR-005', 'FR-006', 'FR-007', 'FR-008', 'FR-009', 'FR-010', 'FR-011', 'FR-014', 'FR-015', 'FR-016', 'FR-017', 'FR-018', 'FR-022', 'FR-023', 'FR-024', 'FR-025', 'FR-026', 'FR-027', 'FR-028', 'FR-029', 'FR-030', 'FR-031', 'FR-032'];

export function readMap(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells.length >= 5 && /^FR-\d{3}$/.test(cells[1])) rows.push({ requirement: cells[1], file: cells[2], name: cells[3] });
  }
  return rows;
}

// the lines of a test file
const linesIn = (file) => fs.readFileSync(path.join(repoRoot, file), 'utf8').split('\n');

export function checkMap(rows, { must = MUST, lines = linesIn, exists = (file) => fs.existsSync(path.join(repoRoot, file)) } = {}) {
  const problems = [];
  for (const requirement of must) if (!rows.some((row) => row.requirement === requirement)) problems.push(`${requirement} is not in the map`);
  for (const row of rows) {
    if (!row.file || !row.name) { problems.push(`${row.requirement} has an empty cell`); continue; }
    if (!exists(row.file)) { problems.push(`${row.requirement}: ${row.file} does not exist`); continue; }
    if (!lines(row.file).filter((line) => /^\s*test\(/.test(line)).map((line) => line.replaceAll("\\'", "'")).some((title) => title.includes(row.name))) problems.push(`${row.requirement}: no test named "${row.name}" in ${row.file}`);
  }
  return problems;
}

test('every Must requirement is mapped to an existing test (NFR-008)', () => {
  const rows = readMap(fs.readFileSync(path.join(repoRoot, 'docs', 'TESTING.md'), 'utf8'));
  assert.deepEqual(checkMap(rows), []);
  assert.equal(MUST.length, 27);
});

test('the check names the requirement when it is missing, the file is gone or the test was renamed', () => {
  const rows = [{ requirement: 'FR-001', file: 'test/a.test.mjs', name: 'builds a page' }, { requirement: 'FR-002', file: 'test/gone.test.mjs', name: 'x' }, { requirement: 'FR-003', file: 'test/a.test.mjs', name: 'old name' }, { requirement: 'FR-005', file: '', name: '' }];
  const problems = checkMap(rows, { must: ['FR-001', 'FR-002', 'FR-003', 'FR-004', 'FR-005'], exists: (file) => file !== 'test/gone.test.mjs', lines: () => ["test('it builds a page', () => {"] });
  assert.deepEqual(problems, ['FR-004 is not in the map', 'FR-002: test/gone.test.mjs does not exist', 'FR-003: no test named "old name" in test/a.test.mjs', 'FR-005 has an empty cell']);
});

test('a test name that only appears in a comment or a string is not a test', () => {
  const lines = () => ["// test('builds a page') was removed", "const name = 'builds a page';"];
  assert.deepEqual(checkMap([{ requirement: 'FR-001', file: 'a', name: 'builds a page' }], { must: ['FR-001'], exists: () => true, lines }), ['FR-001: no test named "builds a page" in a']);
});
