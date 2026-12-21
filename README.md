# RealizePR

**Understand a pull request before you approve it.**

Turn a GitHub pull request into a readable review page: summary, risks, a before/after diagram, a plain-language explanation of every file, diffs, file relations, and an optional per-file AI chat.

One small JSON file per PR describes the review. The tool fetches the diff, stats, commits and import relations itself, so the person (or agent) writing the review only supplies the explanations.

- Zero dependencies. Needs Node 20+ and the [GitHub CLI](https://cli.github.com) (`gh`, logged in) for GitHub PRs; or only `git` to review a local branch (`scaffold <name> <n> --base <ref>`).
- Any number of projects: each project keeps its own config and data in its own repo.
- English by default; any language through a config key (Vietnamese is built in).

## Quick start

```bash
cd your-project
realizepr init                 # shows the files, asks once; or: init --language vi
realizepr doctor               # checks node, gh, chat command
realizepr scaffold your-org/your-repo 12
# fill .realizepr/data/your-repo-12.json (see AUTHORING.md)
realizepr check your-org/your-repo 12
realizepr up                   # http://127.0.0.1:4173/your-repo-12.html
```

Install the `realizepr` command with `npm i -g realizepr`. To run from a clone instead, use `npm link` inside the repo, or call `node /path/to/realizepr/bin/hub <command>`.

## Commands

| Command | What it does |
|---|---|
| `init [--yes] [--language <code>]` | Installs everything: `realizepr.config.json`, `.realizepr/`, the CI workflow and the agent files. Shows the file list, asks once (`--yes` skips it), writes nothing outside a git repository. Run it again to update; your edits are kept. |
| `init --ci` / `init --agent` / `init --config-only` | Only the CI workflow / only the agent skill, `AGENTS.md` block and hooks (Claude Code, Codex, GitHub Copilot; Antigravity gets the skill and `AGENTS.md` only) / only the config and local folders. |
| `uninstall [--ci\|--agent] [--yes]` | Lists and removes the workflow, agent files, hooks and `AGENTS.md` block; your config and review data stay. |
| `guide` | Prints how to write the data file. |
| `doctor` | Checks Node, `gh` login, the chat command and shows the active config. |
| `scaffold <owner/repo> <pr>` | Prints the changed files and creates a stub data file. |
| `scaffold <name> <n> --base <ref> [--head <ref>] [--path <dir>]` | Same for a local git branch, no GitHub. |
| `check <owner/repo> <pr>` | Builds one page. Exit 0 only when every code file has a `what` and belongs to a decision. |
| `build` / `serve [port]` / `up [port]` | Build all pages / build, watch and live-reload / start `serve` in the background. |
| `open <pr>` | Fetches the PR's review file and diff through `gh` (no checkout), builds the page with your own config, serves it locally and opens your browser. Reuses a server of the same project that is already running. |
| `status` / `stop` | Show PID, port and start time of the background server of this project / stop exactly that server. |
| `stats [--since <date>] [--limit <n>]` | Counts the PRs of the last 30 days (500 at most) and how many have a review page, from one `gh` query. Prints on your machine and sends nothing. Says "no data" when there is no PR, and "result incomplete" when the limit is reached. |

## Configuration

`realizepr.config.json` is found by walking up from the current directory (or set `REALIZEPR_CONFIG`). Every key is optional.

```json
{
  "language": "en",
  "dataDir": ".realizepr/data",
  "outDir": ".realizepr/site",
  "cacheDir": ".realizepr/cache",
  "localesDir": ".realizepr/locales",
  "port": 4173,
  "allowedOrigins": [],
  "allowedRepoPaths": [],
  "defaultRepo": null,
  "testPattern": "(\\.spec\\.|\\.test\\.|__tests__|/test/|/tests/|_test\\.)",
  "chat": {
    "enabled": true,
    "command": "claude",
    "model": "haiku",
    "args": ["-p", "--model", "{model}", "--tools", "", "--no-session-persistence", "--disable-slash-commands", "--setting-sources", "", "--system-prompt", "{system}"],
    "timeoutSeconds": 120
  }
}
```

`allowedOrigins` lists extra origins allowed to open the pages and use the chat endpoint (for example the `https://<machine>.<tailnet>.ts.net` URL from `tailscale serve --bg <port>` when you open the hub from a phone). Local origins are always allowed.

`allowedRepoPaths` lists folders outside the project that a git-source review may read (for example `"../other-clone"`).

Relative paths resolve from the folder that holds the config file. Commit `.realizepr/data/` with your project if you want the reviews versioned; `init` ignores `site/` and `cache/`. (`defaultRepo` is reserved and not used yet.)

### Language

`language` selects the UI strings and the language the chat assistant answers in. `en` and `vi` are built in. To add one, copy `locales/en.json` to `<localesDir>/<code>.json` and translate the values (missing keys fall back to English). Keys starting with `c.` are used in the browser. Write the data files (summary, risks, `what`) in whatever language your reviewers read.

### Chat

The "Ask AI" drawer on each file runs `chat.command` with `chat.args` (`{model}` and `{system}` are substituted), writes the prompt to stdin and shows stdout. The default is the `claude` CLI in print mode with no tools. Any command that reads a prompt on stdin and prints an answer works. Set `"enabled": false` to hide the drawer.

## Privacy

**No telemetry.** The tool reaches the network through four paths only: `gh`, the AI command you configured (after you agree on the page), your own CI steps, and installing the package from npm. A test fails if the code adds another. The list is in [docs/PRIVACY.md](docs/PRIVACY.md).

Run realizepr only in repositories you trust: the config of a repository chooses commands (`chat.command`, `plugins`) that run on your machine; see [SECURITY.md](SECURITY.md). The local server listens on 127.0.0.1 only. It answers only local hosts (or those in `allowedOrigins`), accepts chat requests only from those origins and only for PRs that have a data file. Diffs are read through `gh`; `scaffold`, `check`, `build` and `serve` write nothing to GitHub. The optional CI workflow does: it comments on the pull request and publishes the page through the publisher you choose (see [docs/CI.md](docs/CI.md)). When chat is on, the file diff and content are sent to whatever `chat.command` talks to.

## Supported platforms and support

| Platform | Level |
|---|---|
| Linux, Node 20+ | Supported. Tests run in CI. |
| macOS, Node 20+ | Supported. Tests run in CI. |
| Windows through WSL | Experimental: not yet tried (the trial is recorded here when done). Native Windows is not supported. |

Support is best effort from the community: issues and pull requests are read, with no promised answer time. See [CONTRIBUTING.md](CONTRIBUTING.md).

## More

- [AUTHORING.md](AUTHORING.md): how to write a data file (for people and agents).
- [docs/PRIORITY.md](docs/PRIORITY.md): how files are scored for the "Read first" list and how to tune the weights.
- [docs/PRIVACY.md](docs/PRIVACY.md): what leaves your machine, the four network paths.
- [docs/TESTING.md](docs/TESTING.md): which test covers which requirement.
- [docs/ADOPTING.md](docs/ADOPTING.md): adopting realizepr in other projects, current limits, roadmap.
- Vietnamese docs: [docs/vi/](docs/vi/).

## Extending

A plugin is a module listed in `plugins` of `realizepr.config.json` (a path relative to the config, or a package name). It exports `register`:

```js
export function register({ registerSource, onBuilt, parseDiff }) {
  registerSource('my-source', { fetch: ({ repo, number, data }) => ({ meta, files: parseDiff(diffText) }) });
  onBuilt((entries, { siteDir }) => { /* publish, notify, index... */ });
}
```

Set `"source": "my-source"` in a review data file to use it. This API is `0.x` and may change.

## License

realizepr is licensed under the [Apache License 2.0](LICENSE) (`Apache-2.0`). See [NOTICE](NOTICE).
The name and logo are covered by the [trademark policy](TRADEMARK.md). Contributions follow
[CONTRIBUTING.md](CONTRIBUTING.md) (DCO sign-off); report security issues as described in [SECURITY.md](SECURITY.md).

## Share with your team (CI)

`realizepr init --ci` installs a GitHub Actions workflow that builds a static review page for each pull request and links it in one comment. Publishers: `artifact` (default), `cloudflare`, `pages`. See [docs/CI.md](docs/CI.md).

So that a new pull request gets its page without anyone having to remember it, run `realizepr init --ci --agent`: agents are asked to write the page when they open a pull request, and CI leaves an optional reminder when there is none. See [docs/ADOPTING.md](docs/ADOPTING.md).
