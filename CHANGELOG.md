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

### Added
- Reading order: the review page opens with a "Read first" list of every file, highest score first, each with a short reason. Scores come from fixed rules (changed lines, file kind and path, missing companion test, how many changed files import it) and the optional author `flag` on a file of a decision. `priority.weights` in `realizepr.config.json` tunes or turns off each signal. See `docs/PRIORITY.md`.
- `realizepr open <pr>`: shows a PR's review page locally, fetched through `gh` without checking out the branch; reuses a running server of the same project; clear errors for a missing review file, `gh` login, unknown PR and a folder outside a project.
- `realizepr status` and `realizepr stop` for the background server; `up` now reports "started" or "already running" with the PID, keeps its state in `.realizepr/server.json` and stops itself after `server.idleMinutes` (default 30).
- Chat asks for confirmation before the first question of each person (full command, provider, data sent), stores the choice in `.realizepr/local.json` (git-ignored), asks again when the chat command changes, and `chat.enabled=false` still wins. A provider picker offers `claude` and a custom command (`chat.custom`).
- Specific chat errors: missing command, no command configured, timeout.
- The CI comment on a PR now also carries the `realizepr open <pr>` command.

### Changed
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
