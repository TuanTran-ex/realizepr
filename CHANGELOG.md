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

## [0.1.1-rc.1]

### Added
- Release foundation: CI on Linux and macOS, actions pinned to commit SHAs, tag-triggered npm publish with provenance, and a 200-file performance report. This prerelease verifies the publish pipeline and is published under the `next` dist-tag.

## [0.1.0]

### Added
- Initial public release: turn a GitHub pull request into a readable, explained review page.

### Security
- Hardened review data handling, the git source and the local server.
