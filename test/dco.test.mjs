import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findUnsigned } from '../scripts/check-dco.mjs';

test('a commit with a Signed-off-by line is accepted', () => {
  assert.deepEqual(findUnsigned([{ sha: 'aaa', message: 'feat: x\n\nSigned-off-by: A B <a@b.c>\n' }]), []);
});

test('a commit without Signed-off-by is returned', () => {
  assert.deepEqual(findUnsigned([{ sha: 'aaa', message: 'feat: x\n' }, { sha: 'bbb', message: 'fix\n\nSigned-off-by: A B <a@b.c>' }]), ['aaa']);
});

test('an empty list returns an empty list', () => {
  assert.deepEqual(findUnsigned([]), []);
});
