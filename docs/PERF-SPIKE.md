# Performance spike: 200-file PR (WBS-10.1)

Measures NFR-001 (render a PR of up to 200 changed files in under 2 minutes) and NFR-002 (embed at most 200 KB per file and 1,500 KB in total).

## Method

`node scripts/perf-spike.mjs` builds a temporary git repo with a base commit and a head commit, then runs the real CLI (`scaffold`, then `export`, which is the static render used by CI and `build --static`). It prints the wall-clock time of `export`. No runtime dependencies are added.

Sample PR: 200 modified source files (300 lines each, about 27 KB each, 5.3 MB in total) plus one 250 KB file that exceeds the per-file limit. That is 201 changed files, with a diff touching every tenth line.

## Result (2026-12-19, Node v26.15.1, linux x64)

| Metric | Value | Limit | Verdict |
| --- | --- | --- | --- |
| Changed files | 201 | up to 200 | (sample slightly above the bound) |
| Render time (`export`) | 16.4 s, 16.9 s in two runs | under 120 s | **pass** (about 7x margin) |
| Files with full content embedded | 55 | n/a | total limit reached |
| Files shown with a "too large" note | 146 | n/a | per-file or total limit |
| Page size | about 38 MB | none defined | see findings |

**NFR-001: pass.** WBS-10.2 (optimization) is not required.

## Findings on NFR-002

- The per-file limit works: the 250 KB file is not embedded.
- With 27 KB files, the 1,500 KB total limit is reached after 55 files. For a 200-file PR of this size, 146 files get the "too large" note instead of their full content, so the total limit is **not adequate** for a large PR made of mid-sized files. The diff itself is always shown; only the full-file view is dropped.
- The caps count raw source bytes, not HTML output. The rendered page is much larger than 1,500 KB (about 38 MB here), so the caps do not bound the page size. This is not an NFR-001 problem, but a page this size is heavy to open in a browser.

## Recommendation (for the maintainer to decide)

NFR-002 is met as written (the limits are enforced). Whether to raise the total limit, or to cap the rendered HTML size, is a spec decision and is not changed here. If wanted, open an ADR or a follow-up change.

## Reproduce

```
node scripts/perf-spike.mjs            # human-readable
node scripts/perf-spike.mjs --json     # machine-readable
node scripts/perf-spike.mjs --files 100 --lines 500
```
