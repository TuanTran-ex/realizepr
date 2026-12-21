# Changelog

All notable changes to RealizePR are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Versioning policy

RealizePR follows [Semantic Versioning 2.0.0](https://semver.org/).

- **MAJOR**: a breaking change to the CLI, the review data schema, the config file or the workflow templates.
- **MINOR**: a backwards-compatible feature.
- **PATCH**: a backwards-compatible fix.
- While the version is `0.x`, a MINOR release may include breaking changes; they are always listed under "Changed" or "Removed".
- Every release has a section in this file for its exact version, and the `package.json` version matches the release tag (`vMAJOR.MINOR.PATCH`).
- The package has zero runtime `dependencies`; adding one is a policy change and needs an ADR.

## [Unreleased]

## [1.0.0] - 2026-12-21

### 1.0 notes

First stable release. Since 0.1: reading order for files, local review with `open`, `up`/`status`/`stop`, one-command install and uninstall, optional required review page in CI, usage statistics, a map from every Must requirement to a test, and an audit that fails if the code reaches the network outside four paths. No telemetry. Linux and macOS are supported; Windows through WSL is experimental. Support is best effort.

### Added
- `realizepr stats [--since <date>] [--limit <n>]`: counts the PRs of the last 30 days (500 at most) and how many have a review page, from one `gh` query; prints on your machine and sends nothing. "No data" when there is no PR; "result incomplete" with how to narrow the period when the limit is reached.
- `docs/PRIVACY.md` (no telemetry, the four network paths), `docs/TESTING.md` (which test covers which Must requirement), a go-live checklist in `docs/RELEASING.md`, and the README section on supported platforms and support.
- Tests that keep these true: `test/coverage.test.mjs` and `test/network-audit.test.mjs`.
- `realizepr init` installs everything by default (config, CI workflow, agent files): it shows the list of files and the note that hooks and workflows run on everyone's machine, asks once (`--yes` for scripts), and writes nothing when you decline or run outside a git repository. `--ci`, `--agent` and `--agents` install one part. Without `gh` the rest is still installed and the output says what needs it. After install it reminds you what chat sends to the AI and how to turn it off.
- Running `init` again updates only what the tool wrote: files carry a `realizepr:managed sha256=...` marker, and a file you edited is kept with its difference shown.
- `realizepr uninstall [--ci|--agent] [--yes] [--remove-edited]`: lists the workflow, agent files, hook entries and `AGENTS.md` block, asks once and removes them; your config, review data and other files stay.
- `ci.requirePage` (default `false`): when `true`, a PR without a review page gets a red check with instructions; draft, fork and bot PRs are exempt and CI reads the setting from the base branch.
- Reading order: the review page opens with a "Read first" list of every file, highest score first, each with a short reason. Scores come from fixed rules (changed lines, file kind and path, missing companion test, how many changed files import it) and the optional author `flag` on a file of a decision. `priority.weights` in `realizepr.config.json` tunes or turns off each signal. See `docs/PRIORITY.md`.
- `realizepr open <pr>`: shows a PR's review page locally, fetched through `gh` without checking out the branch; reuses a running server of the same project; clear errors for a missing review file, `gh` login, unknown PR and a folder outside a project.
- `realizepr status` and `realizepr stop` for the background server; `up` now reports "started" or "already running" with the PID, keeps its state in `.realizepr/server.json` and stops itself after `server.idleMinutes` (default 30).
- Chat asks for confirmation before the first question of each person (full command, provider, data sent), stores the choice in `.realizepr/local.json` (git-ignored), asks again when the chat command changes, and `chat.enabled=false` still wins. A provider picker offers `claude` and a custom command (`chat.custom`).
- Specific chat errors: missing command, no command configured, timeout.
- The CI comment on a PR now also carries the `realizepr open <pr>` command.

### Changed
- `realizepr init` with no option now installs the CI workflow and the agent files too, after a confirmation, and needs a git repository. The old behaviour (config and local folders only) is `realizepr init --config-only`. `init --ci` and `init --agent` also ask once, and a workflow or skill file you edited is no longer overwritten.
- Chat no longer answers until the person has agreed in the page; existing setups are asked once.
- `.realizepr/.gitignore` also lists `local.json` and `server.json`.

## [0.1.1-rc.1]

### Added
- Release foundation: CI on Linux and macOS, actions pinned to commit SHAs, tag-triggered npm publish with provenance, and a 200-file performance report. This prerelease verifies the publish pipeline and is published under the `next` dist-tag.

## [0.1.0]

### Added
- Initial public release: turn a GitHub pull request into a readable, explained review page.

### Security
- Hardened review data handling, the git source and the local server.
