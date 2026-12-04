import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDiff } from '../src.mjs';

const NEW_FILE_DIFF = 'diff --git a/a.js b/a.js\nnew file mode 100644\nindex 0000000..1111111\n--- /dev/null\n+++ b/a.js\n@@ -0,0 +1 @@\n+const value = 1;\n';

test('parseDiff reads path, additions and deletions of a new file', () => {
  const files = parseDiff(NEW_FILE_DIFF);
  assert.equal(files.length, 1);
  assert.equal(files[0].path, 'a.js');
  assert.equal(files[0].add, 1);
  assert.equal(files[0].del, 0);
  assert.equal(files[0].isNew, true);
});

test('parseDiff returns an empty list for an empty diff', () => {
  assert.deepEqual(parseDiff(''), []);
});
