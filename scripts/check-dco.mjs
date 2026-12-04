#!/usr/bin/env node
// DCO check: every non-merge commit in base..head must carry "Signed-off-by: Name <email>".
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SIGNOFF = /^Signed-off-by: .+ <.+@.+>$/m;

export function findUnsigned(commits) {
  return commits.filter((commit) => !SIGNOFF.test(commit.message)).map((commit) => commit.sha);
}

function readCommits(base, head) {
  const raw = execFileSync('git', ['log', '--no-merges', '--format=%H%x00%B%x01', `${base}..${head}`], { encoding: 'utf8' });
  return raw.split('\x01').map((entry) => entry.replace(/^\n/, '')).filter(Boolean).map((entry) => {
    const [sha, message] = entry.split('\x00');
    return { sha, message: message || '' };
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) { console.error('usage: check-dco.mjs <base> <head>'); process.exit(2); }
  const unsigned = findUnsigned(readCommits(base, head));
  if (unsigned.length) { console.error(`Missing Signed-off-by (use "git commit -s"):\n${unsigned.join('\n')}`); process.exit(1); }
  console.log('DCO ok');
}
