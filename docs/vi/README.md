# realizepr

One small JSON per PR in `data/` -> one review page. No dependencies (Node 24 + `gh`).

    bin/hub serve            # http://127.0.0.1:4173, watches data/, rebuilds + live-reloads
    bin/hub build            # one-off build into site/
    bin/hub scaffold <owner/repo> <pr>   # compact file list + stub JSON (cheap input for the LLM)

Auto (zero tokens): title, stats, commits, every file's diff, files not grouped, cache per head commit.
LLM writes only (content in Vietnamese; keep code identifiers, paths, error codes as is): summary, risks, verify, decisions[{title,why,ask,files(globs)}], notes{path:text}, skip[{match,reason}].
Ticks and verdicts live in the browser (localStorage); "Sao chép phản hồi" copies them for chat.

Optional `guide` block (rendered at the top as "Review guide"):
`guide.diagram {nodes[{id,label,state: new|changed|ctx}], edges[[from,to,label?]]}` (auto-laid-out SVG, left to right),
`guide.beforeAfter {before,after}`, `guide.reading[]` (reading order), `guide.checks[]`, `guide.outOfScope[]`.
Restart `bin/hub serve` after editing src.mjs; editing data/ needs no restart.

"Xem cả file" button per file: fetched on demand from the local server (/__file), content at the PR head commit via `gh api`, cached in cache/. Needs `bin/hub serve`.

Decision schema: `decisions[{title, why, before?, after?, ask, files[]}]`; each `files` entry is a glob string or
`{match, what, look}` — `what` = what this file is/does (shown for every non-spec file; missing = warning), `look` = what to watch while reading.
Spec files (`.spec.`/`.test.`) show only changed `describe/it/test(` lines when opened; button "Xem toàn bộ diff" shows the rest.

"Hỏi Claude" per file: POST /__ask -> `claude -p --model haiku --tools ""` (cwd = tmp, no settings/skills), prompt = PR title + file diff + file content at head
(each capped at 40k chars) + last 8 turns. Needs the `claude` CLI logged in; uses your Claude usage (Haiku). Chats are kept in localStorage per commit+file.
Only requests from 127.0.0.1/localhost origins and PRs listed in data/ are accepted.

Tab "Quan hệ file": directory tree of changed non-spec files + arcs for relative imports between them (parsed from the files at the PR head, TS/JS only, zero tokens).
Nodes are coloured by decision. Optional `relations: [[fromPath, toPath, "label"]]` in data adds dashed arcs the imports can't show (path suffix is enough).

Guide diagram: `guide.diagram` is either one graph `{nodes, edges}` or `{before:{caption,nodes,edges}, after:{...}}` (two stacked panels, like the PR description).
Node `state`: new | changed | ctx | decision | removed. Edge: `[from, to, label?, kind?]`, kind `bad` (hard-coded name check, red dashed) or `good` (capability path, green).
Layout is automatic (left to right, crossings reduced by barycenter sweeps).

UI notes: styles live in style.css; chat is one shared right-hand drawer (chat.client.js) with a conversation per file; diagram labels repeated on several arrows to the same target are drawn once.

Writing the data (plain Vietnamese): short sentences; say what the file does in the product, then what the PR changed; put code names in the sentence only when the reviewer must find them; explain terms once in `guide.glossary` [{term, meaning}]; `decisions[].before/after` describe behaviour, not code.

Agents: read AUTHORING.md before writing a data file. Commands: scaffold, check, up, build, serve.
