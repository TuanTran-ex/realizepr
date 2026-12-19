# Adopting RealizePR in your projects

One installed copy of realizepr serves any number of repositories. Each project keeps its own config and review data; the tool holds none of it.

## 1. Add it to a project (about two minutes)

```bash
cd your-project
realizepr init --language en       # use a built-in code (vi) or your own, see "Language"
realizepr doctor                   # fixes to make are listed with a hint
```

`init` creates:

| Path | Purpose |
|---|---|
| `realizepr.config.json` | Settings for this project (language, folders, port, chat). |
| `.realizepr/data/` | One JSON file per PR. Commit it if you want reviews versioned. |
| `.realizepr/example-pr.json` | A filled example to copy from. |
| `.realizepr/.gitignore` | Ignores `site/` and `cache/` (generated). |

Then paste the snippet `init` printed into the project's `AGENTS.md` (or `CLAUDE.md`, Copilot instructions, etc.) so an agent creates the review page after it opens a PR:

```markdown
## Review page
After opening a PR: read AUTHORING.md of realizepr, run `realizepr scaffold <owner/repo> <pr>`,
fill .realizepr/data/<repo>-<pr>.json, run `realizepr check <owner/repo> <pr>` (must exit 0),
then `realizepr up` and give the user the page link.
```

### Agent automation

`realizepr init --agent` (add `--ci` for the workflow) does the pasting for you, for Claude Code, Codex, GitHub Copilot and Antigravity. To set up only some, name them: `realizepr init --agents codex,copilot` (names: `claude`, `codex`, `copilot`, `antigravity`).

| Tool | Skill (the steps to write the page) | Reminder right after a PR is opened |
|---|---|---|
| Claude Code | `.claude/skills/realizepr-review-page/SKILL.md` | `PostToolUse` hook added to `.claude/settings.json` |
| Codex | `.agents/skills/realizepr-review-page/SKILL.md` | hook added to `.codex/hooks.json`. Codex loads it only in a trusted project, and each user reviews and trusts it once with `/hooks` |
| GitHub Copilot | the same `.agents/skills/` file | `.github/hooks/realizepr.json`. Needs a trusted folder |
| Antigravity | the same `.agents/skills/` file | none: its post-tool hook cannot pass text to the agent |

Every setup also gets a short block in `AGENTS.md`, between `realizepr` markers; only that block is replaced on later runs. Your existing settings and hooks are kept, and an edited skill or Copilot hook file is kept too (delete it and run again for the current version).

The hooks run `command -v realizepr >/dev/null 2>&1 && realizepr agent-hook || true` after shell commands, on the machine of **anyone** who uses these tools in this repository; review them like any other code. They only remind the agent: they write, commit and push nothing. On a machine without `realizepr` they do nothing, which includes Copilot's cloud agent unless its environment installs `realizepr`. When the cloud agent opens a pull request without a shell command, no hook fires; the CI reminder still does.

The Codex, Copilot and Antigravity setups follow each tool's documentation and are **not tested** on the real tools yet. Copilot also reads `.claude/settings.json`; the Claude hook stays silent there, so you are reminded once.

`agent-hook` speaks only when the command opened a PR (its output holds the PR link) and there is no data file for it yet. By default the command must contain `gh pr create`. If your team opens PRs with its own script, list it under `agent.prCommands` in `realizepr.config.json`:

```json
"agent": { "prCommands": ["gh pr create", "my-pr-script create"] }
```

Commit all the written files; `init` warns about any that git ignores.

> Older setups that still have `review-hub.config.json` keep working: it is read when a folder has no `realizepr.config.json`.

## 2. One tool, many projects

- Run commands from inside the project: the config is found by walking up from the current directory, so every project uses its own `.realizepr/`.
- Several projects can share one server only if they share one config. Normally run one `realizepr up` per project and give each a different `port`.
- A monorepo can keep one config at the root; PRs from any repo it can reach with `gh` work, because `repo` is stored in each data file.

## 3. Language

`language` sets the UI and the chat answers. Built in: `en`, `vi`.

To add a language, for example French:

1. Copy `locales/en.json` to `.realizepr/locales/fr.json`.
2. Translate the values only (keep keys and `{placeholders}`). Missing keys fall back to English.
3. Set `"language": "fr"`.

A built-in or contributed locale can live in `locales/` of the tool itself (send a pull request).

The data files are free text, so write them in the language your reviewers read; `AUTHORING.md` explains how.

## 4. Chat provider

The per-file drawer calls an external command. The default is the `claude` CLI, but any CLI that reads a prompt from stdin and prints an answer works:

```json
"chat": { "enabled": true, "command": "my-llm", "args": ["--system", "{system}", "--model", "{model}"], "model": "small" }
```

Set `"enabled": false` to remove the drawer entirely (no AI, nothing is sent to a chat provider). This switch wins over every personal choice: chat is hidden for everyone.

The built-in provider is `claude`. To offer another one, add its CLI as `chat.custom` (`{ "command": "my-ai", "args": [] }`); the picker then lists both. Providers are always called through their CLI; realizepr never stores an API key.

**Consent.** The first time a person asks the AI in a project, the page shows the full command that will run, the provider, the data sent (the content of the file and its diff) and how to turn chat off, and sends nothing until that person agrees. The choice is stored in `.realizepr/local.json`, per person, and is never committed (`realizepr init` adds it to `.realizepr/.gitignore` together with `cache/`, `site/` and `server.json`). If the command in the config changes later, the page asks again. A refusal sends nothing and can be reviewed again from the page.

## Reviewing a PR on your machine

- `realizepr open <pr>` fetches the PR's review file and diff through `gh` (the PR branch is not checked out; your working tree is untouched), builds the page with **your** project's config and plugins, serves it on `127.0.0.1`, prints the address and "Nhấn Ctrl+C để dừng", and opens your browser. Ctrl+C stops the server and removes what it fetched.
- If a server of the same project is already running (`up` or another `open`), `open` hands it the page, prints its PID and address, and exits; it never stops a server it did not start.
- `open` stops with a clear message when the PR has no review file (it says how to create one), `gh` is not logged in or has no access, the PR number is not in the repository, or you are outside a project that uses realizepr.
- `realizepr up` starts the server in the background for agents and automation. It prints `started` or `already running` with the PID, `realizepr status` shows PID, port and project, `realizepr stop` stops exactly that server, and it stops itself after `server.idleMinutes` (default 30) without a request. The state is in `.realizepr/server.json`, which is not committed.
- The server listens on `127.0.0.1` only and refuses requests with a host or origin outside the allowed list (`allowedOrigins`).

## 5. Current limits

| Limit | Detail |
|---|---|
| Diff source | GitHub PRs through `gh`, or any local git clone (see "Without GitHub"). GitLab/Bitbucket PR metadata is not read; review the branch with the git source instead. |
| File relations tab | Import arcs are parsed for TypeScript/JavaScript/Vue, Python, Dart and Go. Other languages show the tree and any `relations` you declare by hand. Matching is by path suffix, so a monorepo with two files of the same module path may link the wrong one. |
| Local server | `realizepr serve` serves pages on 127.0.0.1 only. To share them with a team through CI, see [CI.md](CI.md). |
| Built-in locales | `en`, `vi`. Others are a copy-and-translate away. |

## 6. Without GitHub (git source)

Review a branch of any local clone, no `gh` needed:

```bash
realizepr scaffold my-project 1 --base main --head my-branch   # [--path ../other-clone]
```

This writes a data file with `"source": "git"`, `base`, `head` (and `repoPath` if you pass `--path`; default is the project root). The folder must be a normal git clone; one outside the project is read only when `allowedRepoPaths` in `realizepr.config.json` lists it, for example `"allowedRepoPaths": ["../other-clone"]`. The page shows `merge-base(base, head)..head`. Number and name are just labels. There is no PR link and the state reads LOCAL. Fill, `check`, `up` as usual. `title` in the data file overrides the head commit subject. Uncommitted changes are not included.

## 7. Roadmap

1. Publish to npm so `npx realizepr` works without cloning (the package is ready: `package.json` has `bin`, `files`, `engines`).
2. Import parsers for more languages (Java, Rust, PHP, C#).
3. A screenshot and a sample page in the README.

## 8. Before publishing this repository

- Keep your own review data out of the public repo: move `data/` and `realizepr.config.json` of the original author's workspace into a project, or add them to `.gitignore`.
- `cache/` and `site/` are already ignored.
- The Vietnamese versions of the docs live in `docs/vi/`.
