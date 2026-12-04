import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from './helpers.mjs';

const readKeys = (locale) => Object.keys(JSON.parse(fs.readFileSync(path.join(repoRoot, 'locales', `${locale}.json`), 'utf8'))).sort();

test('English and Vietnamese locales have the same keys', () => {
  assert.deepEqual(readKeys('vi'), readKeys('en'));
});
