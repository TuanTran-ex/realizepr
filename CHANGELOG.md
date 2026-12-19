# Changelog

All notable changes are listed here. This project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.0]

### Added
- CI runs the test suite on Linux and macOS.
- Releases are published to npm from version tags in CI, with provenance.

### Changed
- Static pages stop embedding full-file views once the page reaches `static.embedMaxKbPage` (default 5120 KB); diffs are always kept.
- Every GitHub Action in the repository workflows and the sample workflow templates is pinned to a commit SHA.

## [0.1.0]

### Added
- Initial public release.
