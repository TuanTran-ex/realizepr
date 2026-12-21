# Writing the data file for a PR (for agents and people)

`realizepr guide` prints this file.

Goal: the reviewer opens one page that is easy to understand, and the agent spends few tokens. The tool fetches the diff, stats and import relations. **You only write one short JSON file.**

## Steps
1. `realizepr scaffold <owner/repo> <pr>` prints the changed files (+/-) and creates `<dataDir>/<repo>-<pr>.json`. Read this list instead of the whole diff.
2. Read what already exists, not all the code: the PR body (What/Why/Changes/Risk), `design.md` / `proposal.md` of the change, and open a file only to confirm a detail.
3. Fill the JSON following `examples/example-pr.json`.
4. `realizepr check <owner/repo> <pr>` must exit 0 (every code file has `what`, no file is left in the auto-grouped section). Fix until it passes.
5. `realizepr up`, then open `http://127.0.0.1:<port>/<repo>-<pr>.html`.

## Style (the most important part)
Write in the language your reviewers read (the `language` config only controls the UI, not your text). Short sentences. The reader is a reviewer who may not have read the code.
- Say the **product behaviour** first, then what the PR changes. Do not use function names as the subject.
- Mention function names, files and error codes only when the reviewer has to find them.
- Explain each needed term once in `guide.glossary`.
- `before` / `after` describe behaviour, not code.
- `ask` is one clear question the reviewer can answer with "fine" or "needs change".
- Do not invent: if something is not verified, say so in `risks` or `outOfScope`.

## Fields
```
schemaVersion                 1 (data format version; missing means 1)
repo, pr                      "your-org/your-repo", 65
author                        "agent" or "human": who wrote this file; the page shows a label (missing: "not specified")
summary                       2-4 sentences: what the PR does, why, what users see
risks[]                       easy-to-get-wrong spots + consequence
verify[]                      what was verified (and what was not)
guide.glossary[]              {term, meaning}
guide.diagram                 {before:{caption,nodes,edges}, after:{...}} or one graph {nodes,edges}
                              node {id,label,state: new|changed|ctx|decision|removed}
                              edge [from,to,label?,kind?] kind: bad (hard-coded/removed path) | good
guide.beforeAfter             {before, after} text, used when there is no two-panel diagram
guide.reading[]               reading order with a short reason
guide.checks[]                questions for the reviewer
guide.outOfScope[]            what the PR does not do / is not verified
decisions[]                   3-5 decisions (group changes by meaning, not by folder)
  title, why, before, after, ask
  files[]                     glob or {match, what, look, flag}
                              what = what the file is + what the PR changed (REQUIRED for code files)
                              look = what to watch while reading (optional)
                              flag = why this file needs a close look (optional); raises it in
                                     the "Read first" list, see docs/PRIORITY.md
relations[]                   optional: [fromPath, toPath, "label"] for relations imports cannot show
skip[]                        {match, reason} files not worth reading (agent ledgers, lockfiles...)
notes{path: text}             alternative to `what` per file
```
The file is validated against `schema.json` (`realizepr check` names the offending field); unknown fields are kept. The page warns when the file is older than the latest commit or a changed file has no explanation; the warning never fails CI.

Spec/test files need no `what`: the page shows the changed `describe/it` lines.

## Saving tokens
Do not paste the diff into the JSON. Do not write `what` for spec files. Use globs to group (`comment-adapters/*`). Diagrams are only nodes and edges; layout is automatic.
